#!/bin/bash
# Pushes the image web:build and a release image that names its digest, then asks the server to deploy that release.
# A commit that is no longer the newest of its branch is left out, so that an older one never replaces a newer one.
# Needs OUTPOST_ENV (staging or production), AWS_REGION and AWS_ACCOUNT_ID.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${AWS_REGION:?}" "${AWS_ACCOUNT_ID:?}"
case ${OUTPOST_ENV:?} in
  staging) server=outpost-staging-all ;;
  production) server=outpost-production-app ;;
esac

newest=$(git ls-remote --exit-code origin "$GITHUB_REF" | cut -f 1)
if [[ $newest != "$GITHUB_SHA" ]]; then
  message="Nothing was deployed: $GITHUB_REF_NAME has a newer commit, ${newest::12}. Deploy that one, with Run workflow if it has no run."
  echo "::warning::$message"
  echo "$message" >> "$GITHUB_STEP_SUMMARY"
  exit 0
fi

registry=$AWS_ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com/outpost/web

# Swaps the job's GitHub identity for an hour with the deploy role. No action from someone else sees the token.
AWS_WEB_IDENTITY_TOKEN_FILE=$(mktemp)
export AWS_WEB_IDENTITY_TOKEN_FILE
export AWS_ROLE_ARN="arn:aws:iam::$AWS_ACCOUNT_ID:role/outpost-$OUTPOST_ENV-web-deploy"
sign_in() {
  rm -rf ~/.aws/cli/cache # or it goes on with the hour that has already begun
  curl --fail --silent --show-error --header "Authorization: Bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" \
    "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=sts.amazonaws.com" |
    jq --raw-output --exit-status .value > "$AWS_WEB_IDENTITY_TOKEN_FILE" &&
    aws ecr get-login-password | docker login --username AWS --password-stdin "${registry%%/*}" > /dev/null &&
    signed_in=$SECONDS
}
sign_in

tag=$OUTPOST_ENV-${GITHUB_SHA::12}-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT # a tag cannot be used twice
push() { # push <local image> <name>: prints the pushed image with its digest
  docker tag "$1" "$registry/$2:$tag"
  docker push --quiet "$registry/$2:$tag" > /dev/null
  docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$1" | grep "^$registry/$2@"
}
image=$(push web:build web)
echo "WEB_IMAGE=$image" > infra/stack/images.env
docker build --quiet --file infra/stack/release.Dockerfile --tag web-release:build infra/stack > /dev/null
release=$(push web-release:build release)
digest=${release#*@}

read -r id state < <(aws ec2 describe-instances --query 'Reservations[].Instances[].[InstanceId, State.Name]' --output text \
  --filters "Name=tag:Name,Values=$server" 'Name=instance-state-name,Values=pending,running,stopping,stopped') ||
  { echo "There is no server $server" >&2; exit 1; }
if [[ $OUTPOST_ENV == staging && $state != running ]]; then # it sleeps when nobody needs it
  [[ $state != stopping ]] || aws ec2 wait instance-stopped --instance-ids "$id"
  aws ec2 start-instances --instance-ids "$id" > /dev/null
fi
for _ in {1..60}; do
  online=$(aws ssm describe-instance-information --filters "Key=InstanceIds,Values=$id" --query 'InstanceInformationList[0].PingStatus' --output text)
  [[ $online != Online ]] || break
  sleep 5
done
[[ $online == Online ]] || { echo "The server $server does not answer" >&2; exit 1; }

command=$(aws ssm send-command --document-name "outpost-$OUTPOST_ENV-web-deploy" --instance-ids "$id" --timeout-seconds 300 \
  --parameters "release=$digest" --query Command.CommandId --output text)
# The server has 5 minutes to take the command, and AWS ends it after 78. Waiting longer than that shows how every deploy ended.
status=Pending failed=0 error=$(mktemp) end=$((SECONDS + 85 * 60))
while [[ $status =~ ^(Pending|InProgress|Delayed|Cancelling)$ ]] && ((SECONDS < end)); do
  sleep 5
  ((SECONDS - signed_in < 45 * 60)) || sign_in || true
  if answer=$(aws ssm get-command-invocation --command-id "$command" --instance-id "$id" --query Status --output text 2> "$error"); then
    status=$answer failed=0
  elif ((++failed == 10)); then
    sign_in || true
  elif ((failed == 20)); then
    echo "AWS does not say how the deploy is going. It may still be running. $(< "$error")" >&2
    exit 1
  fi
done
# Anyone can read this log, so it shows only the last line of the server's answer.
aws ssm get-command-invocation --command-id "$command" --instance-id "$id" \
  --query '[StandardOutputContent, StandardErrorContent]' --output json | jq -r '.[] | rtrimstr("\n") | split("\n") | last // empty'
[[ $status == Success ]] || { echo "The deploy did not succeed: $status. The full answer is in AWS, under Run Command." >&2; exit 1; }

# This mark in the image store keeps the running images from being tidied away.
for pushed in "$image" "$release"; do
  docker buildx imagetools create --prefer-index=false --tag "${pushed%@*}:live-$OUTPOST_ENV" "$pushed" > /dev/null 2>&1 ||
    { echo "Could not mark $pushed" >&2; exit 1; }
done
echo "On $OUTPOST_ENV: $digest" >> "$GITHUB_STEP_SUMMARY"
