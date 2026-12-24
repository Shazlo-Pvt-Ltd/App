# Deploy Core, and go back

Everything happens on the VM, in `/srv/shazlo`. Deploying takes about a minute and a half. While `web`
is replaced, requests wait a few seconds; only if it takes over 10 does Caddy answer 502.

## Deploy

1. Check that `core-ci` is green for the commit, and that its image exists:
   `docker manifest inspect ghcr.io/<org>/shazlo-server:<commit>`.
2. If this release changes anything in `shazlo-server/deploy/` or adds a setting to
   `.env.example`, copy the files over and add the setting to `.env` first.
3. Run it:

   ```bash
   cd /srv/shazlo && ./deploy.sh <commit>
   ```

   It runs Django's deployment checks and the migrations, then replaces the containers, waits
   until `web` is healthy, asks `/readyz` and watches for 20 seconds that no other process crashes.
   It ends with `== <commit> is live (before: <older>)`.
4. Open the app and place nothing: the feed, a product and the cart loading is enough.

| It says | What happened | Do |
| --- | --- | --- |
| `The migrations failed. Nothing was replaced` | The old version is still serving | Read the error above it. Fix it in a new commit; there is no hurry |
| `did not become healthy` or `running but not ready` | The new version is in place and not working | Go back (below), then read `docker compose logs --tail=200 web` |
| `worker keeps crashing` (or another process) | The app works, but nothing is sent, embedded or cancelled in time | Its log is printed below. Go back, or fix a missing setting in `.env` and run it again |
| `another deploy is running` | Someone else is deploying | Wait |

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

All of them `chmod 600`, owned by the user who deploys. `secrets/firebase.json`
must also be readable by uid 1000, the user inside the container. The database roles are made with
`db-roles.sql`. For a Postgres that is not on this machine add `?sslmode=verify-full` to both
addresses.

## Other things you may need

```bash
docker compose -f docker-compose.prod.yml ps                       # what is running
docker compose -f docker-compose.prod.yml logs --tail=200 web      # or worker, beat, caddy
docker compose -f docker-compose.prod.yml restart worker           # restart one process
```

`docker compose` needs `IMAGE_TAG` for these: `export IMAGE_TAG=$(tail -1 releases.log | cut -d' ' -f2)`.
Do not use `docker compose up` to deploy: when the migrations fail it has already removed the
running containers.
