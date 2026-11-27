#!/usr/bin/env bash
# Tear an environment down completely to stop all charges.
# usage: scripts/destroy.sh staging|production
set -euo pipefail
ENV="${1:?usage: destroy.sh staging|production}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PROJECT="${PROJECT_NAME:-gqlapp}"
REGION="${AWS_REGION:-ap-south-1}"

echo "Deleting SAM stack ${PROJECT}-${ENV}-api (Lambda, API Gateway, DynamoDB) ..."
aws cloudformation delete-stack --region "$REGION" --stack-name "${PROJECT}-${ENV}-api"
aws cloudformation wait stack-delete-complete --region "$REGION" --stack-name "${PROJECT}-${ENV}-api"

cd "$ROOT/infra"
terraform workspace select "$ENV"
terraform destroy -var-file="env/${ENV}.tfvars"
echo "Note: if security-group deletion times out, Lambda network interfaces are still being released. Wait ~20 min and re-run."
