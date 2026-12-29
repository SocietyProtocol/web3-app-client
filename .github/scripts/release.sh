#!/bin/bash
# Pushes the image web:build and a release image that names its digest, then asks the server to deploy that release.
# Needs: OUTPOST_ENV (staging or production), SERVER_ID, AWS_REGION and AWS_ACCOUNT_ID.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${OUTPOST_ENV:?}" "${SERVER_ID:?is missing in the variables of this repo}" "${AWS_REGION:?}" "${AWS_ACCOUNT_ID:?}"
export AWS_REGION

# Swaps the job's GitHub identity for an hour with the deploy role. No action from someone else sees the token.
AWS_WEB_IDENTITY_TOKEN_FILE=$(mktemp)
export AWS_WEB_IDENTITY_TOKEN_FILE
export AWS_ROLE_ARN="arn:aws:iam::$AWS_ACCOUNT_ID:role/outpost-$OUTPOST_ENV-web-deploy"
curl --fail --silent --show-error --header "Authorization: Bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" \
  "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=sts.amazonaws.com" | jq --raw-output --exit-status .value > "$AWS_WEB_IDENTITY_TOKEN_FILE"

registry="$AWS_ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com"
tag="$OUTPOST_ENV-${GITHUB_SHA::12}-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT" # a tag cannot be used twice
aws ecr get-login-password | docker login --username AWS --password-stdin "$registry"
push() { # push <local image> <name>: prints the pushed image with its digest
  docker tag "$1" "$registry/outpost/web/$2:$tag"
  docker push --quiet "$registry/outpost/web/$2:$tag" > /dev/null
  docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$1" | grep "^$registry/outpost/web/$2@"
}
image=$(push web:build web)
echo "WEB_IMAGE=$image" > infra/stack/images.env
docker build --quiet --file infra/stack/release.Dockerfile --tag web-release:build infra/stack > /dev/null
release=$(push web-release:build release)
release=${release#*@}
echo "Release for $OUTPOST_ENV: \`$release\`" >> "$GITHUB_STEP_SUMMARY"

# The staging server sleeps when nobody needs it. Until it is awake, it takes no command.
[[ $OUTPOST_ENV != staging ]] || aws ec2 start-instances --instance-ids "$SERVER_ID" > /dev/null
id=
for _ in {1..30}; do
  id=$(aws ssm send-command --document-name "outpost-$OUTPOST_ENV-web-deploy" --instance-ids "$SERVER_ID" \
    --parameters "release=$release" --query Command.CommandId --output text) && break
  sleep 10
done
[[ -n $id ]] || { echo 'The server took no command.' >&2; exit 1; }

status=Pending
for _ in {1..180}; do
  sleep 5
  status=$(aws ssm get-command-invocation --command-id "$id" --instance-id "$SERVER_ID" --query Status --output text 2> /dev/null || echo Pending)
  [[ $status =~ ^(Pending|InProgress|Delayed)$ ]] || break
done
# Anyone can read this log, so it shows only the last line of the server's answer.
aws ssm get-command-invocation --command-id "$id" --instance-id "$SERVER_ID" \
  --query '[StandardOutputContent, StandardErrorContent]' --output json | jq -r '.[] | rtrimstr("\n") | split("\n") | last // empty'
[[ $status == Success ]] || { echo "Deploy ended with: $status. The full answer is in AWS, under Run Command." >&2; exit 1; }
