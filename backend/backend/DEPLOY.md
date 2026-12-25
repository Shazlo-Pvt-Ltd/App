# Deploying the legacy API (api.shazlo.store)

This folder is the Django REST API that the live mobile app and the website call at
`https://api.shazlo.store`. It runs as a Render web service behind Cloudflare. (The newer
`shazlo-server/` is a different service and is not deployed yet.)

Until November 2026 the service ran `manage.py runserver` with `DEBUG = True` hard-coded, so
any unknown URL returned Django's debug page listing every route. The settings now read
`DEBUG` and the host list from the environment, with production-safe defaults, and the
service gets a real WSGI server (gunicorn) plus WhiteNoise for the admin's static files.

What the debug pages exposed while DEBUG was on, as reproduced locally with the same code
under `runserver`:

- every 404 listed all URL patterns;
- every 500 listed the process environment and settings. Names containing KEY, SECRET, PASS
  or TOKEN were masked, so `SECRET_KEY`, `DB_PASSWORD`, `RAZORPAY_SECRET`, `SUPABASE_KEY` and
  the Cloudinary key and secret did not show. `DB_HOST`, `DB_USER`, `DB_NAME`,
  `SUPABASE_URL`, `RAZORPAY_ID` and `GOOGLE_CLIENT_ID` did;
- the 500 from `GET /v1/order/all`, which crashes once any order exists, listed each order's
  id and customer name.

No secret value was shown. Rotating the database password is cheap insurance, because its
host and user were public.

Nothing here changes on Render by itself. Someone with access to the Render dashboard applies
the steps below.

## Before you start

In the Render dashboard, open the service that serves `api.shazlo.store` and write down:

1. **Settings → Build & Deploy → Repository and Branch.** The steps assume it builds
   `Shazlo-Pvt-Ltd/App`, branch `main`. If it builds another repo or branch, this change
   reaches production only after it lands there.
2. **Root Directory.** The steps assume `backend/backend` (the folder holding `manage.py`).
   If it is blank, put `cd backend/backend && ` in front of both commands below. The
   recommendation code opens `model/saved_model.pkl` by a relative path, so the process
   must keep running from `backend/backend`.
3. **The current Build Command and Start Command**, so you can go back to them. The live
   server reports `WSGIServer/0.2 CPython/3.10.11`, which is `runserver`, so the start
   command is probably `python manage.py runserver 0.0.0.0:$PORT`.
4. **Environment**: check that no variable named `DJANGO_DEBUG` exists. (A plain `DEBUG`
   variable is ignored by this code.)

## Environment variables

| Variable | What to do | Meaning |
|---|---|---|
| `DJANGO_DEBUG` | **Do not set it.** Delete it if present. | Defaults to off. Only a developer's machine sets `true`. |
| `DJANGO_ALLOWED_HOSTS` | Leave unset. | Defaults to `api.shazlo.store,localhost,127.0.0.1,[::1]`. Render's own `<name>.onrender.com` address (from `RENDER_EXTERNAL_HOSTNAME`, which Render sets) is added automatically. If another domain ever points at this service, set the full comma-separated list, because setting it replaces the default. |
| `DJANGO_CSRF_TRUSTED_ORIGINS` | Leave unset. | Defaults to `https://api.shazlo.store`, which the admin login needs behind Cloudflare. |
| `CORS_ALLOWED_ORIGINS` | Leave unset for now. | Unset keeps today's open CORS. The website (`www.shazlo.store`) calls `/v1/auth/shadow`, `/v1/items/getinitial`, `/v1/user/swipes` and `/v1/user/calculatevector` from the browser. To restrict later: `https://www.shazlo.store,https://shazlo.store` (plus any preview domains that need it). |
| `COD_ORDERS_PER_DAY` | Leave unset. | Most cash-on-delivery orders (one per store in a checkout) that one account may place, or one delivery phone number may receive, in 24 hours; more get a 429. Defaults to 20. |
| `SECRET_KEY`, `DB_*`, `GOOGLE_CLIENT_ID`, `RAZORPAY_ID`, `RAZORPAY_SECRET`, `SUPABASE_*`, `CLOUDINARY_*` | No change. | Already read from the environment. |

## Commands

| Setting | Value |
|---|---|
| Build Command | `pip install -r requirements.txt && python manage.py collectstatic --noinput` |
| Start Command | `gunicorn backend.wsgi:application -c gunicorn.conf.py` |

`gunicorn.conf.py` (next to `manage.py`) binds to Render's `$PORT` and runs **one worker
process with 8 threads** and a 120-second request timeout. One process on purpose: every
swipe rewrites `model/saved_model.pkl` and `model/train_count.txt`, and the product cache
lives in process memory, so several processes would race on those files and each hold their
own copy of the catalogue. That is the same shape as `runserver` today. The file fixes the
worker count, so a `WEB_CONCURRENCY` variable cannot raise it.

The feed is ranked by how close each item is to the user's preference vector. Swipes still
train the model, but since December 2026 nothing reads it to rank: it scored every item the
same for every user.

`collectstatic` runs at build time and needs the same environment variables as the app,
which Render provides to builds.

## Rollout, in two steps

Each step can be checked and undone on its own.

### Step 1: merge (closes the debug page)

Merge the pull request. With auto-deploy on, Render deploys it with the **old** build and
start commands; otherwise use **Manual Deploy → Deploy latest commit**. `runserver` now
starts with DEBUG off. The API works the same; only the admin's CSS is missing until step 2.

Check from any machine:

```bash
curl -s https://api.shazlo.store/
```

Expect a short "Not Found" page, with no "DEBUG = True" and no list of URL patterns.

```bash
curl -s https://api.shazlo.store/v1/liked-items/00000000-0000-0000-0000-000000000000/
```

Expect `{"message":"No liked items found for this user."}` (HTTP 404). That route goes
through Django and the database without writing anything.

### Step 2: switch to gunicorn

In **Settings → Build & Deploy**, set the Build Command and Start Command from the table
above, save, then **Manual Deploy → Deploy latest commit**.

Check:

```bash
curl -sI https://api.shazlo.store/ | grep -i x-render-origin-server
```

Expect `gunicorn` instead of `WSGIServer/0.2 CPython/3.10.11`.

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://api.shazlo.store/static/admin/css/base.css
```

Expect `200`.

In **Logs**, expect `Using worker: gthread` and `Booting worker with pid`, and no
`DisallowedHost` lines. Then open the app: swipe a few cards, like one, add one to the bag,
open Closets.

## If something goes wrong

- **Requests fail with HTTP 400 and the log says `DisallowedHost`**: a hostname reaches the
  service that is not in the list. Set `DJANGO_ALLOWED_HOSTS` to the full list including it.
- **Step 2 deploy fails or the app misbehaves**: put back the old Start Command (from
  "Before you start"), save and deploy. The new settings run fine under `runserver`, so this
  keeps the debug page closed. Render's **Rollback** on the previous deploy also works.
- **The admin login answers "Too many login attempts"**: ten attempts an hour are allowed per
  username, and someone else may have used them up. Restart the service to clear the count.
- **An answer says "Something went wrong. Please try again."**: the real error and its traceback
  are in the Render log, under `Unexpected error answered with`.
- **Do not turn DEBUG on to diagnose a problem in production.** Errors and tracebacks now go
  to the Render log (the `LOGGING` block in `backend/settings.py`), which is where to look.

## Deploying a dependency update

- Use **Manual Deploy → Clear build cache & deploy**. `pip install` never uninstalls, so a
  cached build keeps packages that were removed from `requirements.txt` (December 2026:
  `pillow`, `filelock`, `tornado`).
- `requirements.txt` is written for Python 3.10. Python 3.10 reached its end of life in
  October 2026, so plan the upgrade. Render takes the version from the `PYTHON_VERSION`
  variable or a `.python-version` file; its docs do not mention `runtime.txt`.
- `razorpay` must stay on 2.x. 1.x imports `pkg_resources`, which current `setuptools` no
  longer ships.

## Local development

`manage.py runserver` still works. Debug is off unless you ask for it, so add
`DJANGO_DEBUG=true` to your local `.env` (next to `manage.py`) or the shell environment. With
debug off, `runserver` does not serve `/static/`; run `python manage.py collectstatic` first
if you need the admin's CSS. gunicorn does not run on Windows; use Docker or WSL to try the
production command.

Security findings about who can call which endpoint, and the plan to fix them, are in
[`AUTH-FINDINGS.md`](AUTH-FINDINGS.md).
