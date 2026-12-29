#!/bin/bash
# test.sh <image>: with the limits of compose.yml, neither many pictures, resized or refused, nor one visitor with many
# large, unfinished requests may use up the memory of the web container.
set -euo pipefail
export WEB_IMAGE=${1:?}
cd "$(dirname "$0")"
dir=$(mktemp -d)
compose() { docker compose --project-name "web-test-$$" --project-directory "$dir" --file compose.yml --file "$dir/test.yml" "$@"; }
trap 'compose down --timeout 0 2> /dev/null; rm -r "$dir"' EXIT

mkdir "$dir/env"
touch "$dir/env/web.env" "$dir/env/cloudflared.env"
# The test plays the picture gateway, so nothing is fetched from the real one.
cat > "$dir/test.yml" <<'YML'
services:
  web:
    restart: 'no'
    memswap_limit: 640m # as mem_limit, so that no swap hides a lack of memory
    extra_hosts: ['ipfs.filebase.io:127.0.0.1']
    environment: { NODE_TLS_REJECT_UNAUTHORIZED: '0' }
networks:
  outpost-graph: !override {}
YML
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=ipfs.filebase.io -keyout "$dir/key.pem" -out "$dir/cert.pem" 2> /dev/null
compose up --detach --quiet-pull web
web=$(compose ps --quiet web)

# In a container of its own, so that only the server's memory counts.
status=0
docker run --rm --interactive --network "container:$web" --env KEY="$(< "$dir/key.pem")" --env CERT="$(< "$dir/cert.pem")" \
  "$WEB_IMAGE" node --input-type=module - <<'JS' || status=$?
import { createServer } from "node:https";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

const sharp = createRequire("/app/")("sharp");
let failed = false;
function expect(what, ok) {
  console.log(`${ok ? "ok" : "FAILED"}: ${what}`);
  failed ||= !ok;
}
const home = () => fetch("http://127.0.0.1:3000/", { signal: AbortSignal.timeout(30_000) }).then(({ status }) => status, String);
for (let i = 0; i < 60 && (await home()) !== 200; i += 1) await sleep(1000);

// Pictures as large as people upload them: 12 megapixels, close to 2 MB. Interlaced and progressive ones have to be
// decoded as a whole, which takes the most memory.
const noise = { create: { width: 1000, height: 750, channels: 3, noise: { type: "gaussian", mean: 128, sigma: 25 } } };
const photo = sharp(await sharp(noise).png().toBuffer()).resize(4000, 3000);
const pictures = [
  ["image/jpeg", await photo.clone().jpeg({ quality: 70 }).toBuffer()],
  ["image/jpeg", await photo.clone().jpeg({ quality: 70, progressive: true }).toBuffer()],
  ["image/png", await photo.clone().png({ palette: true, colours: 2, progressive: true }).toBuffer()],
  ["image/png", await sharp({ create: { width: 4000, height: 3000, channels: 4, background: "#12345678" } }).png({ progressive: true }).toBuffer()],
];
console.log(`Pictures: ${pictures.map(([type, { length }]) => `${type} ${length}`).join(", ")}`);
const svg = ["image/svg+xml", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>')];

// The CID ends in the number of the picture, written with the letters a to j.
const cid = (number) => `b${String(number).padStart(58, "0").replace(/\d/g, (digit) => "abcdefghij"[digit])}`;
const SVG = 999;
// From here on they are too large.
const LARGE = 300;
const large = ["image/jpeg", Buffer.alloc(9_000_000)];
createServer({ key: process.env.KEY, cert: process.env.CERT }, (request, response) => {
  const number = Number(request.url.slice(-3).replace(/./g, (letter) => "abcdefghij".indexOf(letter)));
  const [type, body] = number === SVG ? svg : number >= LARGE ? large : pictures[number % pictures.length];
  response.writeHead(200, { "content-type": type, "content-length": body.length }).end(body);
}).listen(443, "127.0.0.1");

const resized = async (url, visitor = "192.0.2.1") => {
  const response = await fetch(`http://127.0.0.1:3000/_next/image?${new URLSearchParams({ url, w: "1080", q: "75" })}`, {
    headers: { accept: "image/webp", "cf-connecting-ip": visitor },
    signal: AbortSignal.timeout(120_000),
  });
  return { status: response.status, type: response.headers.get("content-type"), cache: response.headers.get("x-nextjs-cache"), size: (await response.arrayBuffer()).byteLength };
};
for (const number of [0, 2]) {
  const [type, { length }] = pictures[number];
  const { status, type: got, size } = await resized(`/ipfs/${cid(number)}`);
  expect(`${type} of ${length} bytes becomes ${got} of ${size}`, status === 200 && got === "image/webp" && size < length);
}
expect("The second time it comes from the cache", (await resized(`/ipfs/${cid(0)}`)).cache === "HIT");
for (const url of [`/ipfs/${cid(SVG)}`, "/icons/home.svg", `https://ipfs.filebase.io/ipfs/${cid(0)}`, "https://example.com/a.png"]) {
  const { status } = await resized(url);
  expect(`${url} is refused: ${status}`, status === 400);
}

const alone = await Promise.all(Array.from({ length: 60 }, () => resized(`/ipfs/${cid(0)}`, "192.0.2.2")));
const refused = alone.filter(({ status }) => status === 429).length;
expect(`60 pictures at once for one visitor: ${refused} refused`, refused >= 30);

// 20 at a time, each visitor asking for ten.
async function many(count, url) {
  const answers = [];
  let next = 0;
  await Promise.all(Array.from({ length: 20 }, async () => {
    while (next < count) {
      const number = next++;
      answers.push(await resized(url(number), `198.51.100.${Math.floor(number / 10)}`).catch(String));
    }
  }));
  return answers;
}
const tooLarge = (await many(600, (number) => `/ipfs/${cid(LARGE + number)}`)).filter(({ status }) => status === 413).length;
expect(`600 different pictures of 9 MB, 20 at a time: ${tooLarge} refused as too large`, tooLarge === 600);
const good = (await many(200, (number) => `/ipfs/${cid(100 + number)}`)).filter(({ status, type }) => status === 200 && type === "image/webp").length;
expect(`200 different pictures, 20 at a time: ${good} resized`, good === 200);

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
expect(`Home page during 100 unfinished requests of 9 MB: ${status}`, status === 200);
process.exit(failed ? 1 : 0);
JS
state=$(docker inspect --format '{{.State.Running}} {{.State.OOMKilled}}' "$web")
if [[ $status != 0 || $state != 'true false' ]]; then
  echo "Running, out of memory: $state" >&2
  compose logs --tail 30 web >&2
  exit 1
fi
