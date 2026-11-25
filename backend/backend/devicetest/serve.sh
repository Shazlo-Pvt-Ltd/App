#!/usr/bin/env bash
# The device-test copy of the legacy API: migrate, load the seed data, serve on :8000.
# Used by .github/workflows/app-e2e.yml (Linux and macOS) and devicetest/Dockerfile.
#
# Needs Python 3.10 with `python devicetest/requirements.py` installed, and a Postgres
# database the DB_* variables point at (backend/settings_devicetest.py has the defaults).
# The app's Maestro flows call POST /devicetest/reseed before each flow, so the data is
# fresh for every flow without restarting this server.
set -euo pipefail

# Swipes rewrite model/saved_model.pkl by a path relative to the working directory.
cd "$(dirname "$0")/.."
export DJANGO_SETTINGS_MODULE=backend.settings_devicetest
export PYTHONUNBUFFERED=1

python manage.py migrate --noinput
python manage.py seed_device_test
exec python manage.py runserver "0.0.0.0:${PORT:-8000}" --noreload
