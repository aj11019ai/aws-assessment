# GraphQL Serverless Architecture on AWS (Lambda + ECS Fargate + RDS)

DevOps assessment project. A React app talks to a serverless GraphQL API on AWS.
Infrastructure is code (Terraform + AWS SAM) and ships through one GitHub Actions workflow.

**Design goals:** scalable, secured, cost-effective, and recoverable (RPO/RTO below).

| Layer | Implementation |
|---|---|
| Frontend | React (Vite + TypeScript) in a private S3 bucket behind CloudFront (OAC, HTTPS, security headers, cache policies) |
| Public API | API Gateway HTTP API -> Lambda (TypeScript): GraphQL **queries and mutations** |
| Subscriptions | API Gateway **WebSocket** API -> Lambda + DynamoDB (live updates when an item is created) |
| Private GraphQL | Node.js GraphQL service on **ECS Fargate** behind an **internal** ALB (no public access) |
| Database | **RDS PostgreSQL 16** in private subnets, encrypted, backups + point-in-time recovery |
| Secrets | RDS-managed password in **Secrets Manager** (auto-rotated), read at runtime through IAM |
| CI/CD | One GitHub Actions workflow: test -> scan -> staging -> approval -> production; OIDC (no keys) |
| Monitoring | CloudWatch Logs + alarms -> SNS email; the same alarms guard Lambda canary rollouts |

Traffic: `Browser -> CloudFront (React)`, `Browser -> API Gateway -> Lambda -> RDS`,
`Lambda -> internal ALB -> Fargate GraphQL -> RDS` (the `stats` field), `Lambda -> WebSocket -> Browser` (live updates).

## Documentation

| File | Contents |
|---|---|
| `docs/DESIGN.md` | Architecture diagram, components, **IAM policies and security**, **database setup and security** |
| `docs/OPERATIONS.md` | **CI/CD steps**, **monitoring**, scaling, **rollback strategy**, **disaster recovery (RPO/RTO)** |
| `docs/SIMPLIFICATIONS.md` | What was deliberately left out, why, the risk, and the production upgrade (Loom talking points) |

## Repository layout

```
frontend/          React app
backend-lambda/    SAM template + TypeScript handlers (graphql, websocket, migrate)
backend-fargate/   Private GraphQL service + Dockerfile
infra/             Terraform: main, network, data (RDS), compute (ECR/ECS/ALB), edge (S3/CloudFront), ops (alarms/IAM/outputs)
scripts/           bootstrap.sh, destroy.sh, smoke-test.sh
.github/workflows/ deploy.yml  (tests, deploy, and rollback in one file)
```

## Prerequisites

AWS account and CLI v2 (admin credentials for the one-time bootstrap), Terraform >= 1.6, Docker, Node 24, a GitHub repo.
Default region: `ap-south-1` (Mumbai).

## Deploy (first time, about 20-25 minutes)

1. Format Terraform once, because CI enforces it: `cd infra && terraform fmt -recursive`
2. Configure: `cp infra/env/staging.tfvars.example infra/env/staging.tfvars`, then set `github_repo` (`owner/repo`) and `alarm_email`.
3. Provision: `./scripts/bootstrap.sh staging`
   (creates the ECR repo, pushes a first image, then VPC, RDS, ECS, CloudFront, IAM and alarms; prints `deploy_config` at the end).
4. Confirm the SNS email that AWS sends to `alarm_email`.
5. GitHub -> Settings -> Environments -> **New environment** `staging` -> add variable **`DEPLOY_CONFIG`** = the JSON printed by the script
   (also available any time with `terraform output -json deploy_config`).
6. Push to `main` (or Actions -> Deploy -> Run workflow). The pipeline deploys Lambda (SAM), runs migrations, deploys Fargate,
   smoke-tests the API, then publishes the React app. Open the `site_url` output.

Production (optional): `./scripts/bootstrap.sh production` (use `env/production.tfvars.example`), create the `production`
Environment with the same `DEPLOY_CONFIG` variable and **Required reviewers** (the manual approval gate), then set the
repository variable `ENABLE_PRODUCTION=true`.

## Test

- Automatic: unit tests in CI and `scripts/smoke-test.sh` after every deploy (health, create, list, stats via the private Fargate service, delete).
- Manual API check:
  ```bash
  curl -s -X POST "$API_URL" -H 'content-type: application/json' \
    -d '{"query":"mutation { createItem(title:\"hello\") { id title } }"}'
  ```
- Subscriptions: open the site in two tabs and add an item; it shows up in both and the badge says "Live updates on".
  CLI option: `npx wscat -c "$WS_URL"`, then send `{"type":"subscribe","id":"1","query":"subscription { itemCreated { id title } }"}`.
- Local frontend: `cd frontend && cp .env.example .env.local` (paste the stack outputs), then `npm ci && npm run dev`.

## Roll back

Actions -> **Deploy** -> Run workflow -> pick the environment and enter the last good commit SHA in `ref`. Automatic rollbacks are described in `docs/OPERATIONS.md`.

## Tear down (stops all charges)

`./scripts/destroy.sh staging`

## Cost (approximate, ap-south-1, always on; verify in the AWS pricing calculator)

NAT Gateway about $32/mo, internal ALB about $16-20, RDS db.t4g.micro + 20 GB about $15-18, Fargate 0.25 vCPU / 0.5 GB about $9,
everything else (CloudFront, Lambda, API Gateway, DynamoDB, logs, alarms) a few dollars at demo traffic.
Production settings (Multi-AZ, two NATs, two or more tasks, DR copy) cost roughly double. Deploy, record the demo, then destroy.

## Not verified

Unit tests, type checks, the frontend and Docker builds, `cfn-lint`, `actionlint` and a syntax parse of the Terraform were run in
a sandbox. `terraform plan/apply` and a real AWS deployment were not, so expect to fix small issues on the first apply.
