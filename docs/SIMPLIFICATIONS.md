# What was simplified (and the production upgrade)

This project keeps every requirement of the assessment. These items were left out or simplified on purpose to keep it understandable
and cheap. For each one: what we do instead, the risk, and what to do in production. Use this as the "what I'd do next" section of the video.

| # | Left out | What we do instead | Risk | Production upgrade |
|---|---|---|---|---|
| 1 | **Blue/green + canary for Fargate with CodeDeploy** and an ALB **test listener** | Rolling update with the ECS deployment circuit breaker, plus a smoke test after deploy | A bad version is only caught by health checks and the smoke test, not by a small slice of real traffic. No private final test before the new version takes traffic | CodeDeploy blue/green ECS service: green tasks start next to blue, the test listener (for example port 8080) lets you run the full test suite privately, then traffic shifts 10% / rest with alarm-based automatic rollback and near-instant rollback because blue is still running. (Also check ECS's built-in blue/green option.) Costs extra Fargate tasks during deploys |
| 2 | SSM Parameter Store config layer | One GitHub Environment variable `DEPLOY_CONFIG` pasted from `terraform output` | A manual paste step; stale if infra changes | Publish values to SSM and let the pipeline read them, or manage GitHub variables with Terraform |
| 3 | Separate CloudFormation service role | The deploy role itself is scoped by name prefix, with a Deny on attaching unsafe managed policies | The pipeline identity can create IAM roles under `<name>-api-*`, so a compromised workflow has more reach | A CloudFormation execution role passed with `--role-arn`, plus a permissions boundary |
| 4 | Authentication on the API, WAF | API is public but throttled, with CORS limited to the app origin | Anyone can call the API | Cognito or JWT authorizer on API Gateway and the WebSocket `$connect` route; AWS WAF on CloudFront and API Gateway |
| 5 | Custom domain and ACM certificate | HTTPS with the free `*.cloudfront.net` certificate | Not a friendly URL | Route 53 + ACM certificate in us-east-1, attached to CloudFront |
| 6 | App-specific database user | App uses the RDS master user (password managed and rotated by RDS) | Over-privileged database credentials | Migration creates a limited `app_rw` role; master used for migrations only; IAM database authentication |
| 7 | RDS Proxy | Small connection pools and an optional Lambda reserved-concurrency cap | Lambda bursts could exhaust database connections | RDS Proxy (adds roughly $20 or more per month) |
| 8 | TLS between Lambda and Fargate; RDS CA pinning | Plain HTTP inside the VPC (security-group restricted); TLS to RDS without certificate verification | Traffic inside the VPC is not verified end to end | HTTPS on the internal ALB with a private certificate; bundle the RDS CA and enable `rejectUnauthorized` |
| 9 | Multi-AZ RDS, two NAT gateways, cross-region DR in staging | Single-AZ and one NAT in staging; all three are variables turned on in the production profile | Staging has no AZ or region resilience | Use `env/production.tfvars.example` |
| 10 | CloudWatch dashboard, tracing, container insights | Logs and alarms only | Less visual troubleshooting | Dashboard, X-Ray tracing, Container Insights |
| 11 | Provisioned concurrency for Lambda | Cold starts accepted (a few hundred ms) | Slower first request after idle | Provisioned concurrency on the `live` alias |
| 12 | Full `graphql-ws` subscription protocol | Small documented protocol (`subscribe`, `ack`, `next`) over API Gateway WebSocket | Not compatible with off-the-shelf GraphQL subscription clients | Use AppSync subscriptions or implement `graphql-ws`; replace the DynamoDB table scan-free GSI with sharded topics at large scale |
| 13 | Remote Terraform state | Local state by default; `backend.tf.example` provided | State lost with the laptop; no locking | S3 backend with versioning and DynamoDB or S3 locking |
| 14 | Interface VPC endpoints | One NAT gateway for AWS API access (free S3 and DynamoDB gateway endpoints are included) | NAT cost and single egress point | Interface endpoints for Secrets Manager, ECR and CloudWatch Logs |

Not simplified: private networking, security-group-only database access, OIDC, Secrets Manager, autoscaling, alarms, Lambda canary with
alarm rollback, ECS circuit breaker, smoke tests, point-in-time recovery, and the optional cross-region backup replication.
