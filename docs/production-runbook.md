# Taking Core to production

| | |
| --- | --- |
| Status | Written 2026-12-24. Steps 1 to 4 can be done today; section 6 lists what must be built first |
| Covers | Embeddings (Modal), product photos (Cloudinary), review photos (R2), the Cloudflare lock, the checklist, the final test |
| Related | `architecture.md` sections 9 and 10, ADR 0005, `contracts/README.md`, issues 42, 43, 44 and 60. Day-to-day operation (deploy, roll back, backups, alerts, keys): [`runbooks/`](runbooks/) |

Do every step for **staging** first, then again for production with **different keys**. Never paste a
key into a chat, a ticket or a file in git: type it into the `.env` of the machine that needs it.

Commands marked `powershell` run on your computer from `shazlo-server`. Commands marked `bash` run in Git Bash.

The server has no `uv`. There, after `cd /srv/shazlo` and
`export IMAGE_TAG=$(tail -1 releases.log | cut -d' ' -f2)`, write
`docker compose -f docker-compose.prod.yml exec web python manage.py ...` instead of
`uv run python manage.py ...`.

## What has been tried for real, and what has not

| Piece | State on 2026-12-24 |
| --- | --- |
| Signed product events, Core, worker, CLIP, feed | **Tried** with 35 real products on a laptop: 33 embedded, 2 refused because the shop had deleted the photo |
| Our embedder (`embedder/service.py`) | **Running on Shazlo's Modal account** (`shazlofashions`) since 2026-12-24. `check_live_services`: 3 of 3 passed. Same model as the old service (similarity 0.999996, measured on a laptop) |
| The real vendor portal to Core: sign in, upload, submit, approve, publish, embed, feed | **Tried with the real Modal and Cloudinary accounts**, the portal and Core running on a laptop (the portal's `main` at `0fedf93f`): 7 of 7 products reached the feed. A script set the stock and commission, and called the APIs instead of using the screens |
| Photos on Cloudinary | **Tried on Shazlo's account**: 29 uploads through the portal's API; the original and the app's resized form both open |
| The Cloudflare-only lock in Caddy | **Tried** in containers with test certificates. Not behind the real Cloudflare |
| R2 | **Never run on a real bucket** |
| Staging or production server | **Does not exist yet** |

## 1. Embeddings on Modal

The old service runs on a personal Modal account (`mauryasamanta1508`) and answers anyone who has the
address. Ours is the same model, in our account, behind a key. Modal turns away a call without the
key before starting a machine.

1. Create a Modal account that belongs to Shazlo (not to one person) at modal.com. In its billing
   settings, set a monthly spending limit.
2. Sign this computer in. It opens the browser:

   ```powershell
   uvx modal setup
   ```
3. Deploy. The first time takes several minutes, because the model is built into the image. It prints
   the service's address, like `https://<workspace>--shazlo-embed.<region>.modal.run`. A narrow window cuts it short: it must end in
   `.modal.run`:

   ```powershell
   $env:PYTHONUTF8 = "1"; uvx modal deploy embedder/service.py
   ```
4. Make a key for this environment. It prints a token id (`wk-...`) and a secret (`ws-...`), once:

   ```powershell
   uvx modal workspace proxy-tokens create --name core-staging
   ```

   A new key opens nothing until it is allowed into the environment the service runs in (`main`):

   ```powershell
   uvx modal workspace proxy-tokens allow <token id> main
   ```
5. Put these in the environment's `.env`. The key is the id, a dot, then the secret. Copy only the
   key, not the rest of what Modal printed: Core prints any line of `.env` it cannot read:

   ```
   USE_MODAL=true
   MODAL_EMBED_URL=https://<workspace>--shazlo-embed.<region>.modal.run
   MODAL_TOKEN=<token id>.<token secret>
   ```
6. Check. Expect three `PASS` lines, including "a call without the key is refused":

   ```powershell
   uv run python manage.py check_live_services
   ```
7. Give existing products real vectors, then confirm that none are waiting:

   ```powershell
   uv run python manage.py embed_missing --inline --limit 500
   ```

   ```powershell
   uv run python manage.py embed_missing --dry-run
   ```

New products need nothing: publishing one queues its embedding, and a sweep every five minutes finds
any that were missed. On a laptop with demo products, the sweep also replaces their made-up vectors.

**Cost.** It uses two CPU cores and 2 GB while awake, about USD 0.11 an hour at the prices Modal listed
on 2026-12-24, and nothing while asleep. At most three machines run at once.

**Never change the model alone.** Vectors from two models cannot be compared. A new model needs a new
`MODEL_VERSION` in `shazlo/integrations/modal.py`, after which every product is embedded again.

## 2. Product photos on Cloudinary

Core never uploads product photos. The vendor's browser uploads them to Cloudinary, the portal checks
them, and Core receives only the address. So these settings belong to the **portal's** `vendor-api`:

1. Use a Cloudinary account that belongs to Shazlo. Make a **new API key**: the legacy backend prints
   its key to its log on every upload (bug BE-12), so treat that one as leaked. Turn the old key off
   once the legacy backend no longer uploads.
2. In the portal's environment, set all three, and a different root folder per environment:
   `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`,
   `CLOUDINARY_ROOT_FOLDER=shazlo-staging`.
3. Leave **Strict Transformations** off for now. The app asks for resized photos
   (`w_...,c_limit,q_auto,f_auto`), and strict mode answers 404 to any size not allowed beforehand.
4. Upload one photo through the portal, copy its address, and check that the embedder can read it:

   ```powershell
   uv run python manage.py check_live_services --photo "https://res.cloudinary.com/<cloud>/image/upload/<file>"
   ```

## 3. Review photos on Cloudflare R2

Not needed on launch day: the app cannot write a review yet (checked 2026-12-24), so nothing uploads
to R2. Core runs without it. The backups bucket at the end of this section is needed.

1. In Cloudflare, open R2 and create two buckets, `shazlo-staging` and `shazlo-production`. Leave
   public access off: no `r2.dev` address and no custom domain.
2. On the R2 overview, next to **API Tokens**, choose **Manage**, then **Create Account API token**.
   Permission **Object Read & Write**, limited to **one** bucket. Make one token per bucket.
3. Put these in that environment's `.env`. The endpoint has no bucket name in it:

   ```
   USE_R2=true
   R2_ENDPOINT_URL=https://<account id>.r2.cloudflarestorage.com
   R2_ACCESS_KEY_ID=...
   R2_SECRET_ACCESS_KEY=...
   R2_BUCKET=shazlo-staging
   ```
4. Run `check_live_services` again. Six more `PASS` lines are expected: a wrong-size upload is
   refused, an upload works, its size and type are right, a view link shows it, it is private without
   a link, and it can be deleted.

Backups go in a **third** bucket with its own token, so a leaked app key cannot delete them.

## 4. Lock the server to Cloudflare

Core reads the caller's address from `CF-Connecting-IP`. If anyone could reach the server directly,
they could invent that header and escape every rate limit. Caddy therefore accepts only connections
that carry **our** client certificate, which only our Cloudflare zone holds. Cloudflare's own shared
certificate is not enough, because every Cloudflare customer's traffic carries it.

1. Make the certificates in an empty folder **outside** the repository:

   ```bash
   openssl req -x509 -newkey rsa:4096 -nodes -keyout ca.key -out cloudflare-client-ca.pem -days 1825 -subj "//CN=Shazlo origin pull CA"
   openssl req -newkey rsa:2048 -nodes -keyout client.key -out client.csr -subj "//CN=shazlo cloudflare client"
   echo "basicConstraints=CA:FALSE" > leaf.ext
   openssl x509 -req -in client.csr -CA cloudflare-client-ca.pem -CAkey ca.key -CAcreateserial -out client.pem -days 730 -sha256 -extfile leaf.ext
   ```
2. Cloudflare, **SSL/TLS, Origin Server, Authenticated Origin Pulls, Zone-level, Upload certificate**:
   paste `client.pem` and `client.key`, then switch the zone-level setting **On**. The other sites on
   the zone keep working, because their servers do not ask for the certificate.
3. **SSL/TLS, Origin Server, Origin Certificates, Create Certificate** for the API's hostname. Save the
   certificate as `origin.pem` and the key as `origin-key.pem`. The key is shown once.
4. **SSL/TLS, Overview**: the encryption mode must be **Full (strict)**. It applies to the whole zone, so
   first check that the website's and the old API's servers have valid certificates, or they will break.
5. On the server, put three files in `/srv/shazlo/certs/`: `origin.pem`, `origin-key.pem` and
   `cloudflare-client-ca.pem`. Caddy does not start without them. Keep `ca.key` offline.
6. In the hosting provider's firewall (not `ufw`: Docker's published ports go around it), allow port
   443 only from the ranges at cloudflare.com/ips, and SSH only from your own address.
7. Set `CLIENT_IP_HEADER=CF-Connecting-IP`.
8. Prove it. The first must answer; the second must **fail to connect**:

   ```bash
   curl -i https://<api host>/readyz
   curl -ik --resolve <api host>:443:<server ip> -H "CF-Connecting-IP: 1.2.3.4" https://<api host>/readyz
   ```

Put the expiry of `client.pem` (two years) in a calendar. When it expires, the API goes down.

## 5. Production checklist

**You** means only the owner can do it (accounts, keys, payment). **Build** means code is missing (section 6).

### Accounts and keys
- [ ] You: Shazlo-owned Modal account, spending limit, one key per environment (step 1)
- [ ] You: Shazlo-owned Cloudinary account, new API key, old key retired (step 2)
- [ ] You: the R2 bucket for backups and its token; the review-photo buckets can wait (step 3)
- [ ] You: Cloudflare certificates and Full (strict) (step 4)
- [ ] You: separate Firebase project for staging; sign-in providers and App Check set up in both
- [ ] You: fresh `DJANGO_SECRET_KEY`, both `INTERNAL_HMAC_SECRET_*` and `VENDOR_PUBLISHING_KEYS` per environment, kept in a password manager

### Server
- [ ] You: one always-on VM (Q15), 4 GB memory or more suggested, in an Indian region
- [ ] You: decide the API's hostname. `api.shazlo.store` is in use today and answers 404 for Core's routes, so it is not Core. The app's production build expects Core there
- [ ] Build: Postgres with pgvector on the VM (today's compose file expects a managed one)
- [ ] You: the nightly backup and its restore test in cron ([`runbooks/backup.md`](runbooks/backup.md))
- [ ] You: deploy by hand with `deploy.sh`; `core-ci` on `main` builds the image ([`runbooks/deploy.md`](runbooks/deploy.md))
- [ ] `/readyz` answers through Cloudflare; the direct call is refused (step 4.8)
- [ ] `manage.py check --deploy` and `manage.py check_live_services` pass **on the server**
- [ ] A backup has been restored into an empty database, and the time it took written down

### Selling
- [ ] Build: a way for the portal to reach Core (section 6.1)
- [ ] Build: a screen for stock, commission and order steps (section 6.2)
- [ ] First shop's products published, each with a vector and stock
- [ ] Build (app): register the phone for push. Until then customers get no order messages, so the team tells them by hand. Then `USE_FCM=true` with a service account
- [ ] `ONLINE_PAYMENTS_ENABLED=false` for launch: cash or UPI on delivery

### Legal and store
- [ ] You: terms and privacy pages live, and their dates equal to `LEGAL_TERMS_VERSION` and `LEGAL_PRIVACY_VERSION`
- [ ] You: minimum age agreed (decision log Q12 says 18, Core enforces 13), GST, grievance officer
- [ ] The release's persisted-query list is in Core **before** the app build is published
- [ ] Play Store and App Store data-safety forms filled in

### Watching it
- [ ] An uptime alert on `/readyz`, sent to a phone
- [ ] Error logs and traces reach a backend (`OTEL_*`)
- [ ] Someone knows how to roll back: start the previous image tag

## 6. What must be built before the final test

1. **The portal cannot reach Core in production.** The portal accepts only an `https` address outside
   development. Core's `/internal` routes answer over plain `http` inside the Docker network, and Caddy
   answers 404 for them on the public address. Suggested: let Caddy pass exactly two paths,
   `/internal/v1/events` and `/internal/v1/versions`, and keep 404 for the rest. Both are already
   signed, time-limited and safe to repeat. It changes a rule in `contracts/README.md`, so it needs a decision.
2. **Nobody can set stock or commission, or move an order.** Core has the rules but no screen. Without
   stock, a product never appears in the feed; without commission, it cannot be bought.
3. **Deploy Core's `v2=` signing before the portal publishes to it.** The portal changed how it signs
   on 2026-12-23. A Core without that change refuses every event with 401. Nothing is lost: the portal
   pauses and sends everything later.
4. **The server side:** Postgres in the compose file (it expects a managed one, while Q15 chose the
   VM). The backup, restore and deploy scripts exist ([`runbooks/`](runbooks/)); none has run on a real
   server.

Not blocking, and also missing from the app: push registration and writing reviews.

## 7. The final test

Run it on staging, with a real phone, after sections 1 to 6. Write down the result of every line.

### A. Services
| Do | Expect |
| --- | --- |
| `check_live_services` on the server | `all 3 checks passed` (9 once R2 is on) |
| `embed_missing --dry-run` | `0 product(s) waiting` |
| The two `curl` commands of step 4.8 | An answer, then a refused connection |

### B. A product's journey
| Do | Expect |
| --- | --- |
| In the portal, as a new shop: brand page, then 12 products in 3 clearly different categories. The portal asks for 9 photos of each (front, back, detail, worn, 5 try-on) and allows 60 uploads an hour per person, so use two people or two hours | Photos appear at `res.cloudinary.com` under the staging folder |
| As admin, approve the brand page and the products | The portal's `/v1/admin/outbox/stats` shows `pending` falling to 0 and `dead` at 0 |
| Wait 15 minutes, then `embed_missing --dry-run` (it leaves out products changed in the last 10) | 0 waiting, and no line about more with a job queued. A refused photo is not counted: `worker-embeddings` logs `embedding rejected` |
| Set commission and stock | The products appear in the app's feed |
| Change a product's first photo and approve it | The new photo shows in the app, and nothing is left waiting |
| Set one size's stock to 0 | That size is crossed out |

### C. A customer's journey, on the phone
| Do | Expect |
| --- | --- |
| Install the staging build, browse as a guest, then sign up | The likes made as a guest are kept |
| Like four products of one category, then open a new feed | More of that category, and still some others |
| Filter by price and category | Only matching products |
| Create a closet, invite a second phone | Both see the same items |
| Order with cash on delivery | An order number, and stock goes down by one |
| Order the last unit from both phones at once | Exactly one succeeds |
| Move the order: confirmed, shipped, delivered | The right status in the app each time (and a push, once the app registers for it) |
| Ask for a return | The return shows as requested |
| Delete the account | Signed out, and the same sign-in starts a new account |

### D. When things break
| Do | Expect |
| --- | --- |
| Stop the embedder (`uvx modal app stop shazlo-embedder`), publish a product | The app keeps working; the product waits. Deploy again: it appears by itself |
| Stop Core for five minutes, approve a product meanwhile | It arrives after Core is back |
| Restart the server | Everything returns without help |
| Restore last night's backup into an empty database | The orders are there |

**Go live only when** every line of A, B and C passed, D was tried once, and the checklist has no open line.
