# Design, security and database

## Architecture

```mermaid
flowchart LR
  subgraph GH[GitHub Actions - OIDC, no stored keys]
    T[Test and scan] --> S[Deploy staging + smoke test] --> A{{Approval}} --> P[Deploy production]
  end
  U((Users)) -->|HTTPS| CF[CloudFront]
  CF --> S3[(Private S3 - React build)]
  U -->|POST /graphql| APIGW[API Gateway HTTP API]
  U <-->|WSS| WS[API Gateway WebSocket API]
  subgraph VPC[VPC - private subnets, 2 AZs]
    L[Lambda GraphQL]
    ALB[Internal ALB]
    F[ECS Fargate private GraphQL]
    RDS[(RDS PostgreSQL)]
  end
  APIGW --> L --> RDS
  L -->|stats| ALB --> F --> RDS
  WS --> LW[Lambda WebSocket] --> DDB[(DynamoDB connections)]
  L -->|publish| DDB
  L -.->|push to clients| WS
  SM[Secrets Manager] -.-> L
  SM -.-> F
  L --> CW[CloudWatch logs and alarms]
  F --> CW
  RDS --> CW
  CW --> SNS[SNS email]
  CW -.->|alarm = rollback| CD[CodeDeploy canary]
  GH -->|s3 sync| S3
  GH -->|sam deploy| L
  GH -->|ECR + ECS deploy| F
```

| Component | Why |
|---|---|
| CloudFront + private S3 (OAC) | Cheapest production-grade static hosting; the bucket is never public; HTTPS; `index.html` uncached, hashed assets cached for a year |
| API Gateway HTTP API + Lambda | Public HTTPS address, throttling, CORS and access logs for Lambda. Pay per request |
| API Gateway WebSocket + Lambda + DynamoDB | Lambda cannot hold a connection open. The WebSocket API does, and DynamoDB remembers who subscribed |
| ECS Fargate + internal ALB | Always-warm internal service with connection pooling; reachable only from the Lambda security group |
| RDS PostgreSQL 16 | Private, encrypted, forced TLS, point-in-time recovery |
| Secrets Manager | RDS creates and rotates the password; apps read it at runtime |
| Terraform + SAM | Terraform for the long-lived platform; SAM for Lambda (aliases, CodeDeploy canary, alarm rollback) |

Flows: (1) read/write: Browser -> API Gateway -> Lambda -> RDS. (2) `stats`: Lambda -> internal ALB -> Fargate -> RDS.
(3) Subscription: the browser sends `subscribe` over WSS; after each `createItem`, Lambda pushes the item to every subscriber.

## IAM and security configuration

| Role | Trusted by | Permissions |
|---|---|---|
| `<project>-<env>-github-deploy` | GitHub OIDC, only `repo:<owner/repo>:environment:<env>` | Its own S3 buckets, its CloudFront distribution, its ECR repo, its ECS service, its CloudFormation stack, Lambda/DynamoDB/log/alarm/CodeDeploy resources whose names start with `<project>-<env>`, role creation limited to `<project>-<env>-api-*` with a Deny on attaching anything except the Lambda basic, Lambda VPC and CodeDeploy managed policies |
| Lambda GraphQL role (SAM) | Lambda | `GetSecretValue` on one secret; `Query`/`DeleteItem` on one table; `ManageConnections` on one WebSocket API |
| Lambda WebSocket / migrate roles (SAM) | Lambda | One table / one secret only |
| ECS execution role | ECS | AWS managed pull-image + logs policy only |
| ECS task role | ECS | `GetSecretValue` on one secret |

Network: RDS is not public; its security group accepts 5432 only from the Lambda and Fargate security groups. The ALB is internal and
accepts port 80 only from the Lambda security group; Fargate accepts 8080 only from the ALB; tasks have no public IP. The default
security group has no rules. API Gateway is throttled and CORS is limited to the CloudFront origin.

Data protection: RDS and S3 encrypted; TLS enforced on RDS (`rds.force_ssl`) and S3 (`aws:SecureTransport` deny); S3 public access
blocked and readable only by CloudFront; DynamoDB encrypted with TTL on connection records; containers run as a non-root user with a
read-only filesystem; ECR scans images on push.

Secrets: the database password is generated and rotated by RDS in Secrets Manager. It is never in code, Terraform state, environment
variables or GitHub. Lambda and Fargate fetch it at runtime and reload it automatically after a rotation. GitHub holds no AWS keys:
OIDC issues one-hour credentials per run, and `DEPLOY_CONFIG` contains only IDs and ARNs.

## Database

- RDS PostgreSQL 16, `db.t4g.micro`, gp3 20 GB with storage autoscaling to 50 GB, database `appdb`.
- Private subnet group, `publicly_accessible = false`, security group as above.
- Encrypted (KMS), TLS forced, slow-query logging (1 s) and PostgreSQL logs exported to CloudWatch.
- Backups: 7-day automated backups with point-in-time recovery; Multi-AZ, deletion protection and a final snapshot are switched on
  for production through variables; optional cross-region backup replication (`enable_dr_backup_replication`).
- Migrations: `backend-lambda/src/migrate.ts` applies ordered migrations tracked in `schema_migrations`, under an advisory lock.
  They must be additive (expand/contract), so the previous app version always works with the current schema and rollbacks stay safe.
- Connections: each Lambda container uses at most 2, Fargate at most 5. An alarm fires at 60 connections.
