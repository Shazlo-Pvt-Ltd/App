# Backups: make them, check them, restore one

Every night the whole database goes to a private bucket as one file. Up to a day of data can be lost
(RPO 24 hours); being back should take under 4 hours (RTO), most of it finding out what happened.
Each backup is then restored into a database that is thrown away: only that shows that it is one. The
same runs in CI on every pull request (`deploy/smoke-test.sh`).

Everything happens in `/srv/shazlo`.

## Set it up

1. Make a private bucket used for nothing else, with a token that can only read and write objects in
   that bucket. Give the bucket a lifecycle rule that deletes objects after the time you want to keep
   them: the scripts never delete anything there.
2. Write `.env.backup` (`chmod 600`). For a Postgres that is not on this machine add
   `PGSSLMODE=verify-full` and `PGSSLROOTCERT=/etc/ssl/certs/ca-certificates.crt` (the VM's certificate
   authorities, mounted into the container; for a provider with its own authority, its file instead):

   ```
   PGHOST=<the database server>
   PGUSER=backup_ro
   PGPASSWORD=<its password>
   PGDATABASE=shazlo_core
   BACKUP_BUCKET_URL=https://<account>.r2.cloudflarestorage.com/<bucket>
   BACKUP_ACCESS_KEY_ID=
   BACKUP_SECRET_ACCESS_KEY=
   ```

   No quotes around the values. For a bucket that is not R2 add `BACKUP_REGION=<its region>`.
3. If the database is older than this page, run `db-roles.sql` again: `backup_ro` could not read the
   sequences before, so `pg_dump` stopped.
4. Run `./backup.sh`, then `./restore-test.sh`. Both must succeed before you trust any of this.
5. Add both to the crontab of the user who deploys. The time is UTC; 20:30 is 02:00 in India:

   ```
   30 20 * * * cd /srv/shazlo && { ./backup.sh && ./restore-test.sh; } >>backup.log 2>&1
   ```

The alert `BackupMissing` rings when the newest backup that was also restored is over 26 hours old, so
it notices a backup that was not made, not copied, or cannot be used.

If a restore stops at `unrecognized parameter`, the tools are older than the server: take the newest
`backup` image in `docker-compose.prod.yml` (Dependabot proposes it) and make a new backup. This
happens when a managed Postgres updates itself from, say, 17.10 to 17.12.

The backup holds names, phone numbers and addresses, and is not encrypted beyond what the bucket does
itself. Treat the bucket's token like the database password. The photos are not in it (they are in R2),
and neither is `.env`: keep a copy of the files listed in [`deploy.md`](deploy.md) in the password
manager, because without them there is nothing to start.

## Restore

Restore into a new, empty database, never over the old one: `restore.sh` refuses a database that has
tables. Keep the broken one until everything is settled; it may hold what the backup does not.

1. **Stop everything that writes.** The app shows an error from here on.

   ```bash
   cd /srv/shazlo && export IMAGE_TAG=$(tail -1 releases.log | cut -d' ' -f2)
   ```
   ```bash
   docker compose -f docker-compose.prod.yml stop web worker worker-embeddings beat
   ```
   ```bash
   docker compose -f docker-compose.prod.yml logs --no-color web worker >before-restore.log
   ```

   The last one keeps the logs: Docker throws them away with the containers, at the next deploy.

   Write down the time, and the time of the backup you will use (it is in the file's name, in UTC).
   Everything between the two is what step 6 is about.
2. **Move the broken database aside and make a new one**, as a superuser. Skip the first line if the
   server itself is gone:

   ```sql
   ALTER DATABASE shazlo_core RENAME TO shazlo_core_broken;
   CREATE DATABASE shazlo_core;
   ```

   Then the roles, with the passwords that are in `.env`, `.env.migrate` and `.env.backup` now:

   ```bash
   psql -U postgres -h <server> -d shazlo_core -v ON_ERROR_STOP=1 -v core_migrate_pw="'...'" -v core_app_pw="'...'" -v backup_ro_pw="'...'" -f db-roles.sql
   ```
3. **Restore.** `.env.restore` says where to. It has the same `PG` lines as `.env.backup`, the two SSL
   ones included, but with a superuser. It is all or nothing: after an error the database is still empty.

   ```bash
   ./restore.sh latest
   ```

   Or name a file, `./restore.sh backups/shazlo_core-<time>.dump`; the last three are on the VM.
   Delete `.env.restore` afterwards.
4. **Forget what was remembered about people** who may now have another id, or none:

   ```bash
   docker compose -f docker-compose.prod.yml exec redis-cache redis-cli FLUSHALL
   ```

   Leave `redis-state` alone: it remembers which sign-ins were revoked.
5. **Start**, which also runs the migrations made since the backup: `./deploy.sh $IMAGE_TAG`. Then look
   at the feed, one order in the admin, and the dashboard.
6. **Put right what happened after the backup.** None of this is automatic.

   | What | Do |
   | --- | --- |
   | People who deleted their account are back | First, because it is their right. The old database still knows them, if it can be read: `SELECT id FROM users_user WHERE deleted_at > '<time of the backup>'`. If not, look for `Firebase deletion waiting for the sweep` in Grafana and in `before-restore.log`: each line has the `user` id. Delete them again with the command below |
   | Orders are missing | vendor-admin keeps its own copy of each order, and vendors may be packing them. Compare with it, call those customers and vendors. New orders start 1,000 numbers higher, so no number is used twice |
   | Money was paid for an order that is gone | Razorpay's dashboard lists the payments since the backup. Refund there each one whose order does not exist. `PaymentsNeedAPerson` rings for the ones whose webhook arrives later |
   | Orders are at an older step than they were | Razorpay and vendor-admin are right, Core is behind. Repeat the step from vendor-admin. Core's version numbers of these orders are behind too, so vendor-admin ignores Core's next events about them until they catch up |
   | vendor-admin gets some events a second time | Nothing: it drops an event it already has |
   | Products changed by vendors | The portal's nightly comparison sends again what Core is behind on |
   | New accounts, closets, carts, swipes | Gone. Signing in again makes the account again |

   ```bash
   docker compose -f docker-compose.prod.yml exec web python manage.py delete_accounts <user id> <user id>
   ```
7. **Make a new backup** (`./backup.sh`), and write down what happened and how long it took.

## The whole VM is gone

1. A new VM with Docker (Compose 2.32 or newer) and only the ports 22, 80 and 443 open, in the host's
   own firewall. `ufw` on the VM does nothing for the ports Docker opens. Caddy lets only Cloudflare
   in by itself ([`deploy.md`](deploy.md)).
2. `/srv/shazlo`: the contents of `shazlo-server/deploy/` at the running commit, and from the password
   manager the files listed in [`deploy.md`](deploy.md).
3. `docker login ghcr.io` with a token that can read packages (GitHub, Settings, Developer settings).
4. If the database was on that machine: a new Postgres 17 with pgvector, then "Restore" above from
   step 2. If it was not, let the new address in at its firewall.
5. `./deploy.sh <commit>`, with the last commit known to be live (GitHub, Actions, `core-ci`).
6. Point the API's name (`DOMAIN` in `.env`) in Cloudflare at the new address.
7. The crontab from "Set it up", and `./backup.sh`.

What was in Redis is gone: queued tasks (the timers find their work again in Postgres), rate limits,
and the revocations of the last hour.

## Rehearsals

| When | What | Result |
| --- | --- | --- |
| 2026-12-24 | `backup.sh` to a stand-in for S3 on a developer machine, `restore-test.sh` from there. 60 products, 348 KB | Dump, upload and check 3 s; new Postgres, restore, migrations and read 11 s. Refused as they should be: a wrong bucket key, a wrong password, half a file, a database in use. Found and fixed: `backup_ro` could not read sequences, so no backup could be made at all; a backup made with Postgres 17.10 tools from a 17.12 server could not be restored |
| | On staging, with the real bucket | Not done yet: there is no staging VM |
