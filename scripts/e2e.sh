#!/bin/bash
# The built function in AWS's own Lambda image, on a network of its own: npm run build, then npm run e2e.
set -euo pipefail

image="${LAMBDA_IMAGE:-public.ecr.aws/lambda/nodejs:24}"
node="${NODE_IMAGE:-node:24-slim}"
network="internetdata-cloudfront-$$"

cd "$(dirname "$0")/.."
docker network create "$network" > /dev/null
trap 'docker rm -f "$network" > /dev/null 2>&1; docker network rm "$network" > /dev/null' EXIT
docker run --rm --detach --name "$network" --network "$network" --network-alias function --memory 512m \
    -v "$PWD/dist:/var/task:ro" -e AWS_LAMBDA_FUNCTION_NAME=us-east-1.internetdata -e AWS_REGION=eu-west-1 \
    -e AWS_ACCESS_KEY_ID=test -e AWS_SECRET_ACCESS_KEY=test -e AWS_ENDPOINT_URL_SECRETS_MANAGER=http://stand-in:9001 \
    "$image" index.handler > /dev/null
docker run --rm --network "$network" --network-alias stand-in -v "$PWD:/app:ro" -w /app "$node" \
    node scripts/e2e.mjs "http://function:8080/2015-03-31/functions/function/invocations" ||
    { docker logs "$network" 2>&1 | tail -40; exit 1; }
