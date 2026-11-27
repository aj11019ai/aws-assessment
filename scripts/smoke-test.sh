#!/usr/bin/env bash
# Post-deploy smoke test: exercises the whole chain (API Gateway -> Lambda -> RDS and -> private Fargate).
# usage: scripts/smoke-test.sh https://<api-id>.execute-api.<region>.amazonaws.com/graphql
set -euo pipefail
API_URL="${1:?usage: smoke-test.sh <graphql-url>}"

gql() { curl -fsS --retry 5 --retry-delay 5 -X POST "$API_URL" -H 'content-type: application/json' -d "$1"; }

echo "1/5 health";               gql '{"query":"{ health }"}' | jq -e '.data.health == "ok"' >/dev/null
echo "2/5 create (Lambda->RDS)"; ID=$(gql '{"query":"mutation { createItem(title:\"smoke test\") { id } }"}' | jq -er '.data.createItem.id')
echo "3/5 list";                 gql '{"query":"{ items(limit: 5) { id } }"}' | jq -e '.data.items | length >= 1' >/dev/null
echo "4/5 stats (Lambda->private Fargate->RDS)"
gql '{"query":"{ stats { totalItems source } }"}' | jq -e '.data.stats.source == "fargate-private-graphql"' >/dev/null
echo "5/5 delete";               gql "{\"query\":\"mutation { deleteItem(id: \\\"$ID\\\") }\"}" | jq -e '.data.deleteItem == true' >/dev/null
echo "Smoke test passed"
