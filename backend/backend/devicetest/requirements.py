"""Print backend/backend/requirements.txt for the device-test server, as UTF-8.

Three differences from the file itself: it may be saved as UTF-16 (pip copes, sed and grep do
not), and psycopg2 becomes psycopg2-binary at the same version, which installs from a wheel
on Linux and macOS instead of compiling against libpq. Production still installs psycopg2.
Pillow is added: backend/devicetest.py draws the seed products' photos with it, and nothing in
the real API uses it.

    python devicetest/requirements.py > /tmp/devicetest-requirements.txt
"""
import pathlib
import re
import sys

# The newest Pillow for Python 3.10 (runtime.txt); 13 needs Python 3.11.
DEVICE_TEST_ONLY = ["pillow==12.3.0"]

raw = (pathlib.Path(__file__).resolve().parent.parent / "requirements.txt").read_bytes()
if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
    text = raw.decode("utf-16")
else:
    text = raw.decode("utf-8-sig")

for line in text.splitlines():
    line = line.strip()
    if not line:
        continue
    sys.stdout.write(re.sub(r"^psycopg2==", "psycopg2-binary==", line) + "\n")
for line in DEVICE_TEST_ONLY:
    sys.stdout.write(line + "\n")
