# Deploy Core, and go back

Everything happens on the VM, in `/srv/shazlo`. Deploying takes about a minute and a half. While `web`
is replaced, requests wait a few seconds; only if it takes over 10 does Caddy answer 502.

## Deploy

1. Check that `core-ci` is green for the commit on `main`. Its last job, `publish`, puts the image at
   `ghcr.io/<org>/shazlo-server:<commit>`. A commit that did not touch Core has none, and neither has
   one that was followed by another merge before CI was done: take the next one that has.
2. If an app release or update is waiting for this deploy, its list of queries must be in the commit,
   in `shazlo-server/shazlo/api/persisted_documents/`. Production refuses every query that is not on
   a list ([ADR 0011](../adr/0011-persisted-queries-committed-allow-list.md), "Release order").
3. If this release changes anything in `shazlo-server/deploy/` or adds a setting to
   `.env.example`, copy the files over and add the setting to `.env` first.
4. Run it:

   ```bash
   cd /srv/shazlo && ./deploy.sh <commit>
   ```

   It runs Django's deployment checks and the migrations, then replaces the containers, waits
   until `web` is healthy, asks `/readyz` and watches for 20 seconds that no other process crashes.
   It ends with `== <commit> is live (before: <older>)`.
5. Open the app and place nothing: the feed, a product and the cart loading is enough.

| It says | What happened | Do |
| --- | --- | --- |
| `The migrations failed. Nothing was replaced` | The old version is still serving | Read the error above it. Fix it in a new commit; there is no hurry |
| `did not become healthy` or `running but not ready` | The new version is in place and not working | Go back (below), then read `docker compose -f docker-compose.prod.yml logs --tail=200 web` |
| `worker keeps crashing` (or another process) | The app works, but nothing is sent, embedded or cancelled in time | Its log is printed below. Go back, or fix a missing setting in `.env` and run it again |
| `another deploy is running` | Someone else is deploying | Wait |
| It is live, but the app and the browser get `403` with no text | Caddy does not know the address the call came from | See "Only Cloudflare gets in" below |
| It is live, but Cloudflare shows its own error page (520 to 526) | Caddy refuses Cloudflare's connection: Authenticated Origin Pulls is off, or `certs/cloudflare-client-ca.pem` is another authority's | [Production runbook](../production-runbook.md), section 4 |

## Go back

```bash
cd /srv/shazlo && ./deploy.sh <older commit>
```

`releases.log` in the same folder lists what was live and when. Migrations are not undone, and do not
need to be: a release only adds to the schema, and removes something only after no running version
uses it (`docs/architecture.md` section 9.6). For the same reason never go back past a commit that an
app build in people's hands needs for its queries (ADR 0011).

## Files on the VM

`/srv/shazlo` holds the contents of `shazlo-server/deploy/` plus:

| File | Holds |
| --- | --- |
| `.env` | The settings, as in `shazlo-server/.env.example`. `DATABASE_URL` uses the role `core_app` |
| `.env.migrate` | One line: `DATABASE_URL` for the role `core_migrate`. Only the `migrate` container reads it |
| `.env.backup` | What `backup.sh` needs ([`backup.md`](backup.md)) |
| `secrets/firebase.json` | The Firebase service account ([`keys.md`](keys.md)) |
| `certs/origin.pem`, `certs/origin-key.pem` | The Cloudflare origin certificate |
| `certs/cloudflare-client-ca.pem` | The authority behind the certificate Cloudflare presents to us. Caddy does not start without it ([production runbook](../production-runbook.md), section 4) |

All of them `chmod 600`, owned by the user who deploys. The exception is `secrets/firebase.json`: it
must belong to uid 1000, the user inside the container (`sudo chown 1000 secrets/firebase.json`). The database roles are made with
`db-roles.sql`. For a Postgres that is not on this machine add
`?sslmode=verify-full&sslrootcert=/etc/ssl/certs/ca-certificates.crt` to both addresses: without
`sslrootcert` the certificate check has no authorities to check against and the deploy fails.

The VM must be able to read the image from ghcr.io. Once, with a token that may only read packages:

```bash
docker login ghcr.io -u <github user>
```

## Only Cloudflare gets in

Two locks, since Core believes the caller's address Cloudflare sends along and rate limits count by
it. Caddy accepts a connection only with the client certificate our Cloudflare zone presents
([production runbook](../production-runbook.md), section 4), and answers 403 to a call from an address
outside Cloudflare's. The list of addresses is in `docker-compose.prod.yml`; Cloudflare announces
changes, which are rare. To compare:

```bash
curl -s https://www.cloudflare.com/ips-v4 https://www.cloudflare.com/ips-v6
```

An address that is missing: set `ORIGIN_ALLOWED_RANGES` in `.env` to the whole new list and deploy the
same version again. To see that the lock works, call the VM from your own computer. It must **fail to
connect**. `<DOMAIN>` is the name set in `.env`; with any other name the call fails for that reason
alone, and shows nothing:

```bash
curl -k -i --resolve <DOMAIN>:443:<the VM's address> https://<DOMAIN>/readyz
```

The collector checks `/readyz` on a port of Caddy's that is open inside the Docker network only.

## Other things you may need

```bash
docker compose -f docker-compose.prod.yml ps                       # what is running
docker compose -f docker-compose.prod.yml logs --tail=200 web      # or worker, beat, caddy
docker compose -f docker-compose.prod.yml restart worker           # restart one process
```

`docker compose` needs `IMAGE_TAG` for these: `export IMAGE_TAG=$(tail -1 releases.log | cut -d' ' -f2)`.
Do not use `docker compose up` to deploy: when the migrations fail it has already removed the
running containers.
