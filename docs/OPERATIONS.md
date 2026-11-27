# Operations: CI/CD, monitoring, scaling, rollback, disaster recovery

## CI/CD pipeline (`.github/workflows/deploy.yml`)

| Trigger | What happens |
|---|---|
| Pull request | Test job only |
| Push to `main` | Test -> deploy `staging` -> (if enabled) approval -> deploy `production` |
| Manual run | Pick the environment and optionally an older commit (`ref`) = rollback. Tests are skipped because that commit was already tested |

**Test job:** typecheck and unit tests (Lambda, Fargate), Docker build, frontend build, `terraform fmt` and `validate`, `sam validate --lint`,
Trivy scan for HIGH/CRITICAL vulnerabilities and committed secrets (fails the build).

**Deploy job, for each environment (staging first):**
1. Assume the environment's role with OIDC; load `DEPLOY_CONFIG`; check it belongs to this environment.
2. Record the live ECS task definition and Lambda `live` version (rollback targets).
3. `sam build` and `sam deploy`. Staging uses `AllAtOnce`; production uses `Canary10Percent5Minutes` guarded by a CloudWatch alarm.
4. Run database migrations (invoke the `migrate` Lambda).
5. Build the image (tag = commit SHA), push to ECR, render the task definition, deploy to ECS, wait for a stable service.
6. Smoke test the backend (API Gateway -> Lambda -> RDS and -> private Fargate).
7. Build React with the API URLs, upload to S3 (hashed assets cached for a year, `index.html` never cached), invalidate CloudFront, smoke test.
8. If any step after the backend rollout fails, a final step restores the previous ECS task definition and Lambda version.

Configuration: one GitHub Environment variable per environment (`DEPLOY_CONFIG`) plus the optional repository variable `ENABLE_PRODUCTION`.
No secrets are stored in GitHub. A `concurrency` group stops two deployments to one environment from overlapping.

## Monitoring (CloudWatch)

Logs: Lambda, API Gateway access logs, ECS, RDS PostgreSQL (JSON lines, 14-day retention).
Example Logs Insights query: `fields @timestamp, msg, ms, errors | filter msg = "graphql_request" | sort @timestamp desc`

| Area | Alarms (all notify the SNS email topic) |
|---|---|
| Lambda GraphQL | errors, throttles, p95 duration over 3 s, canary errors (drives rollback) |
| WebSocket / API | WebSocket Lambda errors, HTTP API 5xx |
| Fargate / ALB | CPU and memory over 80%, target 5xx, no healthy hosts, latency over 1 s |
| RDS | CPU over 80%, connections over 60, free storage under 3 GB, low freeable memory |

## Scaling

| Tier | Mechanism |
|---|---|
| Lambda | Automatic. Optional `ReservedConcurrency` parameter caps concurrency to protect the database |
| Fargate | Target-tracking auto scaling on CPU (60%) and requests per target (300); min/max per environment; scale-in cooldown 120 s |
| RDS | Storage autoscaling; scale up by changing `db_instance_class`; read replica for read-heavy loads. RDS compute does not auto-scale (Aurora Serverless v2 would, at higher cost) |
| Cost control | Graviton Lambdas, one NAT and a small RDS in staging, 14-day logs, `destroy.sh` |

## Rollback strategy

| Layer | Trigger | Action |
|---|---|---|
| Lambda | Canary alarm fires while traffic shifts (production) | CodeDeploy shifts traffic back to the previous version |
| CloudFormation | Stack deploy fails | Automatic stack rollback |
| Fargate | New tasks fail health checks | ECS deployment circuit breaker restores the last healthy task definition |
| Pipeline | Smoke test or a later step fails | Final step restores the previous ECS task definition and Lambda version; the frontend is only published after the backend passes |
| Manual | A bad release is found later | Run **Deploy** with the last good commit in `ref` |
| Database | Bad migration | Additive migrations keep old code working; restore from backup for destructive mistakes |

Demo ideas: (1) deploy a Lambda that throws to production and show the alarm and automatic rollback; (2) deploy a Fargate image that
fails `/health` and show the circuit breaker; (3) run **Deploy** with an older `ref`.

## Disaster recovery

| Scenario | RPO (data loss) | RTO (time to recover) | How |
|---|---|---|---|
| Availability zone failure | about 0 (synchronous) | 1-2 minutes | RDS Multi-AZ failover; Fargate and Lambda already span 2 AZs. **Needs `db_multi_az = true` (production profile)** |
| Accidental delete or bad data | up to 5 minutes | 30-60 minutes | Point-in-time restore to a new instance, validate, then switch the app over |
| Whole region failure | minutes (backup replication lag) | 2-4 hours | Needs `enable_dr_backup_replication = true`. Restore the replicated backup in `dr_region`, `terraform apply` the stack there, run the pipeline against the new region |
| Lost frontend, images, Lambdas | none (all in Git) | 30-60 minutes | Re-run the pipeline |

These are targets to be confirmed by a restore test, not guarantees. The cheap staging profile runs single-AZ with no DR replication,
so it only provides the point-in-time row; the production profile provides all rows. Do one restore test and show it in the Loom.
Keep Terraform state in a versioned S3 bucket with locking (`infra/backend.tf.example`) for team use.
