# Monitoring: set it up, and what to do when an alert rings

Core's processes and the VM send metrics, traces and logs to `otel-collector`, which passes them on
to one place that keeps them. The alerts (`shazlo-server/deploy/monitoring/alerts.yaml`) and the
dashboard (`dashboard.json` there) are files in this repository, so changing one is a pull request.

## Set it up

Needed once: a place that takes OTLP and has Prometheus, Loki and Tempo behind Grafana. Grafana Cloud
does. Which one to use is not decided yet.

1. In `/srv/shazlo/.env` set these four, then `./deploy.sh <the running commit>`:

   ```
   OTEL_ENABLED=true
   COMPOSE_PROFILES=telemetry
   OTEL_BACKEND_ENDPOINT=<the OTLP address you were given>
   OTEL_BACKEND_AUTH=Basic <base64 of user:token>
   ```

   `ENVIRONMENT` must be `production` on the production VM: the alerts on missing metrics look for
   that word.
2. Import `dashboard.json` in Grafana (Dashboards, New, Import).
3. Load the alerts: `mimirtool rules load alerts.yaml --address=... --id=... --key=...`, then point
   the severity `page` at whoever is on call and `ticket` at a channel or mailbox.
4. Add an uptime check from outside on `https://<DOMAIN>/readyz` (`DOMAIN` as set in `.env`). Everything above runs on or
   watches from the VM, so only this one notices that Cloudflare or DNS is the problem.
5. Try it: stop `beat` for ten minutes (`dc stop beat`, `dc` as below). `SchedulerStopped` must ring.

To see the dashboard on your own machine: `docker compose -f deploy/monitoring/docker-compose.yml up -d`.

## When it rings

First look at the top row of the dashboard and at "Errors in the logs". Did it start with a deploy
(the vertical line "New version")? Then go back first ([`deploy.md`](deploy.md)) and look later.

`dc` below stands for `docker compose -f docker-compose.prod.yml`, run in `/srv/shazlo`.

### Page: act now

| Alert | Means | Do |
| --- | --- | --- |
| `CoreNotReady` | `/readyz` does not answer 200 through Caddy | `dc ps`. `web` unhealthy: `dc logs --tail=200 web`. All healthy: open `/readyz`; it names what it cannot reach, Postgres or Redis |
| `NothingReported` | Nothing has arrived for 5 minutes | Can you reach the VM? If not, restart it at the host. If yes: `dc ps otel-collector`, `dc logs --tail=50 otel-collector` |
| `SchedulerStopped` | `beat` reports nothing, so no timer runs: orders are not cancelled, refunds are not retried | `dc logs --tail=100 beat`, `dc restart beat` |
| `WorkersStopped` | Nothing has finished a background task for 15 minutes | `dc logs --tail=100 worker`, `dc restart worker worker-embeddings`. Tasks wait in Redis and are not lost |
| `ServerErrors` | At least 5 answers in 10 minutes were "Unexpected error" or, outside GraphQL, a status of 500 or more | "What was refused or failed" names the operation, or the address and status (`internal/...` is vendor-admin, `webhooks` is Razorpay); the log line has the traceback and a `trace_id` |
| `CheckoutFailing` | A customer could not buy | As above. `payment_unavailable`: look at Razorpay's status page; cash on delivery still works, and `ONLINE_PAYMENTS_ENABLED=false` hides online payment |
| `AppQueriesUnknown` | The app in people's hands asks for queries this version does not have | Deploy the Core version that carries that app release's queries. Never go back past it (ADR 0011) |
| `PaymentsNeedAPerson` | Money arrived that matches no order | `dc logs worker \| grep "need a person"` lists the event ids. Find the payment in Razorpay's dashboard, then refund it there or correct the order. The alert ends a week after the last one |
| `RefundsStuck` | A refund failed, or Razorpay has not finished it within a day | `dc logs worker \| grep refund`. Look the payment up in Razorpay's dashboard. Is there enough balance? A failed refund of a *second* payment (reason "The order was already paid") is sent again from the admin, Refunds; never issue it as a new refund of the order |
| `OrderTimersStuck` | An order past 48 hours was not cancelled | The log of `worker` says why, `could not cancel order ...` |
| `UnpaidOnlineOrders` | An unpaid online order still holds stock after an hour | Usually Razorpay cannot be asked whether it was paid (`cannot ask razorpay about ...`). It is not cancelled until it can be, on purpose |
| `DiskAlmostFull` | Over 92% | `docker system df`; `docker image prune -a` removes old versions. Then `du -xh / \| sort -h \| tail` |

### Ticket: the next working day

| Alert | Means | Do |
| --- | --- | --- |
| `FeedSlow` | The slowest 5% take over 0.8 s | Open a slow `graphql Feed` trace and see which query takes the time |
| `OrderUnconfirmed` | A vendor has not confirmed for 36 hours | Call the vendor. The order is cancelled at 48 hours |
| `OutboxBacklog` | vendor-admin has not taken an event for half an hour | Is vendor-admin up? Events go out in order once it is |
| `OutboxFailed` | Events were given up on, and hold back later ones of the same order | Django admin, Outbox events, delivery "Failed". Fix what `last_error` says, select them, "Send the selected failed events again" |
| `BackupMissing` | The newest backup that was also restored as a test is over 26 hours old, or there is none | `tail -50 backup.log` says why. Then by hand: `./backup.sh`, `./restore-test.sh` ([`backup.md`](backup.md)) |
| `FirebaseDeletionPending` | A deleted account still has its Firebase user | The log says `not configured` (is `FIREBASE_SERVICE_ACCOUNT_FILE` set?) or `failed`. It is tried every ten minutes |
| `ProductsNotEmbedded` | An approved product waits for its vector and is not in the feed | Is the embedding service up? `dc logs --tail=100 worker-embeddings` |
| `EmbeddingsFailed` | Some photos could not be read for a day | `dc logs worker-embeddings \| grep "embedding rejected"` lists the products: the vendor must replace the photo. It is tried again once a day |
| `TaskFailing` | One background task keeps failing | The log of `worker` with the task's name |
| `QueueBacklog` | Over 100 tasks wait | Is something slow or failing? If it is only volume, raise `--concurrency` |
| `BacklogUnreadable` | One of the gauges cannot be read, so its alert is blind | `dc logs beat \| grep "could not read a gauge"` |
| `DiskFilling` | Over 80% | As `DiskAlmostFull`, without the hurry |
| `MemoryLow` | Over 90% in use for 15 minutes | `docker stats --no-stream` |
| `CertificateExpiring` | The origin certificate ends within 14 days | Cloudflare, SSL/TLS, Origin Server: make a new one, replace the two files in `certs/`, `dc restart caddy` |
