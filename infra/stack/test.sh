#!/bin/bash
# test.sh <image>: one visitor with many large, unfinished requests must not use up the memory of the web container.
set -euo pipefail
image=${1:?}
web=$(docker run --detach --read-only --memory 512m --memory-swap 512m --env NODE_OPTIONS=--max-old-space-size=320 "$image")
trap 'docker rm --force "$web" > /dev/null' EXIT

# In a container of its own, so that only the server's memory counts.
docker run --rm --interactive --network "container:$web" "$image" node --input-type=module - <<'JS'
import { connect } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

const home = () => fetch("http://127.0.0.1:3000/", { signal: AbortSignal.timeout(30_000) }).then(({ status }) => status, String);
for (let i = 0; i < 60 && (await home()) !== 200; i += 1) await sleep(1000);

const size = 9_000_000;
await Promise.all(Array.from({ length: 100 }, () => new Promise((resolve) => {
  const socket = connect(3000, "127.0.0.1", () => {
    socket.write(`POST / HTTP/1.1\r\nhost: localhost\r\ncontent-length: ${size}\r\n\r\n`);
    socket.write(Buffer.alloc(size - 1), resolve);
  });
  socket.on("error", resolve);
})));
await sleep(2000);
const status = await home();
console.log(`Home page during 100 unfinished requests of 9 MB: ${status}`);
process.exit(status === 200 ? 0 : 1);
JS
[[ $(docker inspect --format '{{.State.Running}} {{.State.OOMKilled}}' "$web") == 'true false' ]]
