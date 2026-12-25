# Replace a key or password

When one leaked, when someone who knew it leaves, and otherwise once a year.

**It leaked?** Make the old one useless first and accept the errors that follow, then read the row
again calmly. Look at what it was used for in the meantime. Taking it out of git or a chat does not
help: whoever saw it has it.

How it goes for every row below, on the VM in `/srv/shazlo`:

1. Make the new one. For the ones we make up ourselves:
   `python3 -c "import secrets; print(secrets.token_urlsafe(48))"`.
2. Change the line in `.env` (or the file the row names), and in the password manager.
3. `./deploy.sh <the running commit>`. It refuses settings that production does not accept and
   replaces only the containers whose settings changed. The running commit is the last line of
   `releases.log`.
4. Do what the row says under "Check", then switch the old one off where it came from.

| Setting | Where the new one comes from | What happens meanwhile | Check |
| --- | --- | --- | --- |
| `DJANGO_SECRET_KEY` | Make it up | Everyone is signed out of the Django admin. Customers notice nothing: their sign-in is Firebase's | Sign in to the admin |
| `DATABASE_URL` (role `core_app`), `.env.migrate` (`core_migrate`), `.env.backup` (`backup_ro`) | Make it up, letters and digits only. Run `db-roles.sql` again with all three passwords, the unchanged ones too ([`backup.md`](backup.md)) | Connections that are open go on; new ones fail until step 3, so do it directly after | `/readyz`, then `./backup.sh` |
| `INTERNAL_HMAC_SECRET_INBOUND`, `INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS` | Make it up. The old one goes into `_PREVIOUS` | Nothing, in the order of [`05-api-design.md`](../05-api-design.md) section 8.1: Core first, then vendor-admin, then empty `_PREVIOUS`. After a leak leave `_PREVIOUS` empty: vendor-admin's calls fail until it has the new one | `dc logs web \| grep "previous secret"` has stopped |
| `INTERNAL_HMAC_SECRET_OUTBOUND` | Make it up | vendor-admin must accept both first. If it does not, events wait in the outbox and are sent later | `OutboxBacklog` stays quiet |
| `VENDOR_PUBLISHING_KEYS` | `python3 -c "import secrets; print(secrets.token_hex(32))"` | Nothing: add `k2=<new>` after a comma, deploy, let the vendor portal sign with `k2`, then remove `k1` and deploy | Publish a product in the portal |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Razorpay dashboard, Account & Settings, API keys. Choose to keep the old one for a day, unless it leaked | Nothing while both work | Dashboard, "What was refused or failed": no `payment_unavailable` |
| `RAZORPAY_WEBHOOK_SECRET` | Make it up; set it in Razorpay's webhook settings and here within minutes | Webhooks signed with the other one are answered 400 (`razorpay webhook with a bad signature`). Razorpay sends them again, and Core asks Razorpay itself about unpaid orders | A test event from Razorpay's webhook page answers 200 |
| `FIREBASE_SERVICE_ACCOUNT_FILE` | Google Cloud console, IAM, Service accounts, Keys, Add key. Replace `secrets/firebase.json` (it must belong to uid 1000), then `dc restart worker` | Deleting Firebase users and push messages wait or fail; signing in does not use it | `FirebaseDeletionPending` stays quiet |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | Cloudflare, R2, API tokens: only this bucket, read and write | Review photos cannot be uploaded or seen with the old one switched off (their links are signed with it), so switch it off a day later, unless it leaked | Upload a review photo and open it |
| `BACKUP_ACCESS_KEY_ID`, `BACKUP_SECRET_ACCESS_KEY` (in `.env.backup`) | As above, for the backup bucket. No deploy needed | Nothing | `./backup.sh`, then `./restore-test.sh` |
| `MODAL_TOKEN` | `uvx modal workspace proxy-tokens create`, then `allow <token id> main` ([production runbook](../production-runbook.md), step 1) | New products wait for their vector | `check_live_services` passes (`ProductsNotEmbedded` needs two hours to ring) |
| `WHATSAPP_TOKEN` | Meta, WhatsApp Manager, System users | Messages are not sent | The log of `worker` |
| `OTEL_BACKEND_AUTH` | The monitoring service: a token that may only write | No metrics and no alerts until step 3 | The dashboard has data from the last minute |

The origin certificate in `certs/` is not a setting: see `CertificateExpiring` in
[`monitoring.md`](monitoring.md). `dc` stands for `docker compose -f docker-compose.prod.yml`.
