"""Gunicorn settings for the Render web service. Start command and env vars: DEPLOY.md.

Run from this directory (the one holding manage.py): the recommendation code opens
model/saved_model.pkl by a relative path.

One worker process with threads, the same shape as the `manage.py runserver` it replaces:
- every swipe rewrites model/saved_model.pkl and model/train_count.txt, and the item cache
  (every product with its embedding) lives in process memory. Several worker processes
  would race on those files and each hold their own copy of the catalogue;
- the process also loads pandas and scikit-learn, so a second worker roughly doubles
  memory on a small instance.
`workers` is fixed here on purpose so a WEB_CONCURRENCY variable on the host cannot raise it.
"""

import os

bind = f"0.0.0.0:{os.environ.get('PORT', '8000')}"
workers = 1
worker_class = "gthread"
threads = 8

# The first feed request after a restart loads the whole catalogue. runserver had no time
# limit, so leave slow requests room before gunicorn kills the worker.
timeout = 120
graceful_timeout = 30

# Request lines and errors go to stdout/stderr, which Render shows as the service log.
accesslog = "-"
errorlog = "-"
# The default format without query strings or the referer: the checkout page is opened with
# the customer's phone number in its URL. %(U)s is the path alone; the logger class keeps it
# percent-encoded. No %(u)s: the API has no HTTP sign-in, and gunicorn takes it from a header.
access_log_format = '%(h)s %(l)s - %(t)s "%(m)s %(U)s %(H)s" %(s)s %(b)s "%(a)s"'
logger_class = "api.utils.access_log.PathAsSentLogger"
