#!/usr/bin/env bash
# Pull a pre-built image from AWS ECR onto the outpost EC2 host and recreate one service.
set -euo pipefail

INSTANCE_ID="${INSTANCE_ID:-i-02994d9540a69390d}"
REGION="${AWS_REGION:-us-east-1}"
REGISTRY="${ECR_REGISTRY:-019141478782.dkr.ecr.us-east-1.amazonaws.com}"

: "${ECR_IMAGE:?set ECR_IMAGE}"
: "${IMAGE:?set IMAGE}"
: "${SERVICE:?set SERVICE}"

WORKDIR="$(mktemp -d)"
trap 'rm -rf "$WORKDIR"' EXIT

PARAMS="$WORKDIR/params.json"
python3 - "$REGION" "$REGISTRY" "$ECR_IMAGE" "$IMAGE" "$SERVICE" "$PARAMS" <<'PY'
import json, sys
region, registry, ecr_image, image, service, path = sys.argv[1:]
script = f"""set -eu
exec 9>/tmp/society-deploy.lock
echo "waiting for the deploy lock"
flock 9
aws ecr get-login-password --region {region} | docker login --username AWS --password-stdin {registry}
docker pull "{ecr_image}"
if docker image inspect "{image}" >/dev/null 2>&1; then
  docker tag "{image}" "{image}-prev" || true
fi
docker tag "{ecr_image}" "{image}"
cd /opt/society
docker compose -f apps.yml up -d --no-deps --force-recreate "{service}"
docker image prune -f || true
echo "DEPLOY_OK {service} ({ecr_image})"
"""
json.dump({"commands": [script]}, open(path, "w"))
PY

COMMAND_ID="$(aws ssm send-command \
  --region "$REGION" \
  --instance-ids "$INSTANCE_ID" \
  --document-name AWS-RunShellScript \
  --timeout-seconds 600 \
  --comment "deploy-ecr ${SERVICE}" \
  --parameters "file://${PARAMS}" \
  --query Command.CommandId --output text)"
echo "command ${COMMAND_ID}"

for _ in $(seq 1 120); do
  STATUS="$(aws ssm get-command-invocation \
    --region "$REGION" \
    --command-id "$COMMAND_ID" \
    --instance-id "$INSTANCE_ID" \
    --query Status --output text 2>/dev/null || echo Pending)"
  echo "status ${STATUS}"
  case "$STATUS" in
    Success)
      aws ssm get-command-invocation \
        --region "$REGION" \
        --command-id "$COMMAND_ID" \
        --instance-id "$INSTANCE_ID" \
        --query StandardOutputContent --output text
      exit 0
      ;;
    Failed|Cancelled|TimedOut)
      aws ssm get-command-invocation \
        --region "$REGION" \
        --command-id "$COMMAND_ID" \
        --instance-id "$INSTANCE_ID" \
        --query StandardErrorContent --output text
      exit 1
      ;;
  esac
  sleep 5
done

echo "timed out waiting for ${COMMAND_ID}"
exit 1
