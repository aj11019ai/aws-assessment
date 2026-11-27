#!/usr/bin/env bash
# First-time provisioning of one environment (infra + first container image).
# usage: scripts/bootstrap.sh staging|production
set -euo pipefail
ENV="${1:?usage: bootstrap.sh staging|production}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/infra"

[ -f "env/${ENV}.tfvars" ] || { echo "Create infra/env/${ENV}.tfvars from env/${ENV}.tfvars.example first"; exit 1; }

terraform init
terraform workspace select -or-create "$ENV"

# 1) Create the ECR repository first, so an image exists before the ECS service starts
terraform apply -auto-approve -var-file="env/${ENV}.tfvars" -target=aws_ecr_repository.graphql
PROJECT="$(grep -E '^project' "env/${ENV}.tfvars" | cut -d'"' -f2 || true)"; PROJECT="${PROJECT:-gqlapp}"
REGION="$(grep -E '^region' "env/${ENV}.tfvars" | cut -d'"' -f2 || true)"; REGION="${REGION:-ap-south-1}"
REPO_URL="$(aws ecr describe-repositories --region "$REGION" \
  --repository-names "${PROJECT}-${ENV}-graphql" \
  --query 'repositories[0].repositoryUri' --output text)"
case "$REPO_URL" in ""|None) echo "ECR repo ${PROJECT}-${ENV}-graphql not found"; exit 1;; esac

aws ecr get-login-password --region "$REGION" | docker login --username AWS --password-stdin "${REPO_URL%%/*}"
docker build --platform linux/amd64 -t "${REPO_URL}:bootstrap" "$ROOT/backend-fargate"
docker push "${REPO_URL}:bootstrap"

# 2) Everything else (VPC, RDS, ECS, CloudFront, IAM, alarms ...)
terraform apply -var-file="env/${ENV}.tfvars"

echo
echo "Infrastructure ready. Next:"
echo "  1. Confirm the SNS alarm e-mail subscription."
echo "  2. In GitHub > Settings > Environments > ${ENV}: add the variable DEPLOY_CONFIG with the JSON printed below"
echo "     (or: terraform output -json deploy_config | gh variable set DEPLOY_CONFIG --env ${ENV} --repo OWNER/REPO)"
echo "  3. Push to main (or run the Deploy workflow) to deploy the Lambda backend, migrations, Fargate and the React app."
echo
terraform output -json deploy_config
