# The app on its own server

One deploy is one small release image. It holds `compose.yml`, `settings.txt`, `check.sh` and `images.env`, which
names the app image by digest. The server gets only the digest of that release image. The scripts on the server, which
fetch the settings, start the release and go back when it fails, are not in this repo.

The workflow builds the image and runs `test.sh` on it beside the other tests, without any rights in AWS. Only when all
of them have passed does the next job push that same image and deploy it. `test.sh` needs only Docker.

## Deploying

`.github/workflows/deploy.yml` starts with every push: `staging` deploys to staging, `main` to production, each only
after the checks and the browser smoke tests. To repeat a deploy: Actions > **Deploy to the app server** > Run workflow. "Re-run jobs" never deploys and ends with an
error that says so. Deploys of one branch wait for each other, and a commit that is no longer the newest of its branch
by then is not deployed: the run says so and stays green. When the newest one fails its tests, neither goes live.

The stack `graph` has to run on that server first, because it owns the network `outpost-graph`, and its
gateway has to accept the query `BadgeDetails` before this app is released: until then
badge pages show an error.

The public hostname of the tunnel points to `http://web:3000`, with "HTTP Host Header" (`httpHostHeader`) left empty.
Cloudflare then passes the name in the browser's address bar on as it is. The app compares that name with the one the
wallet signed: with another one every upload is refused with "This page is out of date".

Variables of the repo (Settings > Secrets and variables > Actions > Variables). None of them is a secret:

| Name | Value |
| :-- | :-- |
| `AWS_REGION` | |
| `STAGING_PUBLIC_ENV`, `PRODUCTION_PUBLIC_ENV` | The `NEXT_PUBLIC_*` lines of `.env.example`. Every visitor can read them in the browser. Any other line is refused. |

`AWS_ACCOUNT_ID` is a secret of the repo (the tab beside it), only so that GitHub masks it in the deploy logs.

The deploy role `outpost-<environment>-web-deploy` accepts only `deploy.yml` on the right branch.

## Settings on the server

`settings.txt` is the whole list. The gateway's and kubo's addresses are in `compose.yml`.

## Who may call what

| Route | Who | Limits |
| :-- | :-- | :-- |
| Pages | Everyone, GET and HEAD only | 600 requests at once per visitor, then 10 a second |
| `POST /api/graphql` | Everyone, only the queries of `src/queries` | The same allowance, counted apart; body 128 KB |
| `POST /api/profile` | Whoever signs this very upload with a wallet (site, route and content), not older than 5 minutes | 30 uploads at once per visitor, then one a minute; two at a time, four in all; 10 seconds for the body and one more per 16 KB received, at most 60; body 3 MB |
| `POST /api/upload-metadata` | The same | The same uploads; body 9 MB, 10 objects, 10 pictures of 2 MB, 100,000 characters of text |
| `GET /ipfs/<cid>` | Everyone, pictures only | 1000 at once per visitor, then 1000 a minute; 10 MB a picture |
| `GET /_next/image` | Everyone, only pictures of the app itself and `/ipfs/<cid>`, no SVG | 20 at once per visitor, then one a second; for `/ipfs/<cid>` also 1000 at once and then 1000 a minute for all visitors together, because Next.js fetches it without their address; 2 MB a picture; above 16 megapixels it is passed on as it is |
| `GET /api/copywriting/<name>` | Everyone, a fixed list of files | |

A visitor is the address in `CF-Connecting-IP`, for IPv6 its /64 network. All visitors of one IPv6 /48 together get ten
times the allowance of one, and two uploads at a time. This does not stop someone with many IPv4 addresses or /48
networks: what holds then are the gateway's own limit and the four uploads at a time, which such a person can keep
busy. Cloudflare sets that header itself, so it can
be trusted only while nothing but the tunnel reaches the container. The counts are in memory: a deploy resets them, and
a second container would count on its own.

No route fetches an address that a visitor chooses. The nearest to it is `/ipfs/<cid>`: the host is fixed, and the CID
has to look like one. The signature check of contract wallets asks the RPC to call the wallet's address.

## Memory

The container has 640 MB, of which Node's heap may take 320. Measured on a laptop with 2 processor cores for the
container, without swap, and an invented gateway answer of 40 badges with 1,000 holders and 1,000 managers each, all
with a bio of 500 characters, and 40 communities with 1,000 badges each. A click is a page opened by a link inside the
app: the server then renders less than for a whole page. "Mixed" is half whole pages (home, badges FAQ, communities,
badges) and half clicks (on a badge, a community, its form for a new badge, a user):

| At the same time, for 75 seconds | Heap, at most | Container, at most |
| :-- | --: | --: |
| 24 pages, mixed | 140 MB | 189 MB |
| 24 pages, mixed, and 40 queries through `/api/graphql` | 137 MB | 217 MB |
| 24 pages, mixed, 40 queries and 20 large pictures | 140 MB | 454 MB |
| 24 pages, mixed, and 20 large pictures | 140 MB | 509 MB |
| 24 whole pages and 20 large pictures | 146 MB | 532 MB |
| 24 clicks on badges and nothing else | 155 MB | 205 MB |
| 100 clicks on badges and nothing else, for 40 seconds | 183 MB | 245 MB |
| 100 whole badge pages and nothing else, for 40 seconds | 237 MB | 356 MB |

The container was looked at once a second, so short peaks can be higher. With uploads at the same time it was not
measured. A lower limit for the heap (256 MB) saved nothing.

## Pictures

Next.js resizes pictures on the server, two at a time. `test.sh` asks for 200 different ones, 20 at a time and close
to 2 MB each: that took up to about 540 MB and did not fit in 512 MB every time, so the container has 640 MB. Every
picture that waits is held in memory whole. One visitor cannot have more than about 20 waiting. Several visitors
together can: pages then answer slowly, and far more than 20 large pictures at the same moment can still use the
memory up; then the container starts again.

The results are kept in `/app/.next/cache`, a tmpfs of 32 MB that counts towards the 640 MB. A volume would have no
limit of its own size. A deploy empties it.

## Outgoing connections

For a filter on the way out. The browser's own connections (wallets, analytics, RPC) are not in here.

| From | To | Port | For |
| :-- | :-- | :-- | :-- |
| web | `eth-mainnet.g.alchemy.com` (production), `eth-sepolia.g.alchemy.com` (staging) | 443 | Signatures of contract wallets |
| web | `<bucket>.s3.filebase.com` | 443 | Uploads |
| web | `ipfs.filebase.io` | 443 | Pictures |
| web | `gateway`, `kubo-proxy` | 8080, 5002 | Network `outpost-graph`, never leaves the server |
| cloudflared | `region1.v2.argotunnel.com`, `region2.v2.argotunnel.com` | 7844, TCP and UDP | The tunnel. A filter that reads TLS names also has to allow `cftunnel.com`, `h2.cftunnel.com` and `quic.cftunnel.com`. |
| both | The server's DNS | 53 | |
