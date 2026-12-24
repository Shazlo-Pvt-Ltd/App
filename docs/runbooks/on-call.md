# On call for Core

You do not have to know the code. You have to notice, make it stop getting worse, and call someone in
time.

## Before your first week

- You can sign in to: the VM over SSH, Grafana, the Django admin, Cloudflare, Razorpay, the password
  manager, and GitHub.
- A test page reaches your phone, also when it is silent.
- You have deployed once and gone back once on staging ([`deploy.md`](deploy.md)).

## When the phone rings

1. **Say that you are on it** in the team channel, with the time. Write there what you see and what you
   do, as you do it: that is the report.
2. **How bad is it?** Open the app: does the feed load, does a product open, does the cart open?

   | | Means | Then |
   | --- | --- | --- |
   | **Down** | Nobody can use the app or buy, or data is wrong or visible to the wrong person | Now, at any hour. Call a second person after 30 minutes |
   | **Hurt** | Something fails for some people, or money is stuck | Now in the daytime, else first thing in the morning |
   | **Ticket** | Nobody notices yet | The next working day |

3. **Make it stop before you understand it.** In this order:
   - Did it start with a deploy? Go back: `./deploy.sh <older commit>`, a minute.
   - Look the alert up in [`monitoring.md`](monitoring.md) and do what its row says.
   - Only online payment is broken: `ONLINE_PAYMENTS_ENABLED=false` in `.env`, then deploy the running
     commit. Cash on delivery goes on.
   - The database is lost or damaged: [`backup.md`](backup.md). Read all of "Restore" first.
   - A key leaked: [`keys.md`](keys.md).
4. **Tell people** when it is down for more than 15 minutes: the vendors, and customers on the
   channel you use for that.
5. **It is over** when the alert is quiet and you have opened the app yourself.

Never, however late it is: delete a volume or a database, run `docker compose down -v`, restore over
the database that is there, edit rows by hand without a second person, or switch TLS or signature checks
off.

## Afterwards

The next working day, one page: what people noticed, from when to when, what caused it, what stopped
it, and one thing that would have made it shorter. No names of who did what. The one thing becomes an
issue.

## Every week

- Tickets from the alerts: each is done or has an issue.
- `tail -9 /srv/shazlo/backup.log`: do the numbers of people, products and orders look right?
- The dashboard for the last 7 days: is anything slowly climbing (disk, memory, response times)?
- Hand over in writing: what is still open, what was odd.
