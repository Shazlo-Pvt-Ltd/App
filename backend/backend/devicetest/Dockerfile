# The device-test API for running the app's Maestro flows on your own machine.
# Built and started by compose.yaml in this folder; see app/docs/device-testing.md.
# Python matches runtime.txt (3.10).
FROM python:3.10-slim

WORKDIR /srv
# The script reads requirements.txt from the folder above its own.
COPY requirements.txt /tmp/
COPY devicetest/requirements.py /tmp/devicetest/
RUN python /tmp/devicetest/requirements.py > /tmp/devicetest-requirements.txt \
    && pip install --no-cache-dir -r /tmp/devicetest-requirements.txt

# A copy, not a mount: swipes rewrite model/saved_model.pkl and model/train_count.txt, and
# those changes stay in the container instead of your git checkout.
COPY . /srv

EXPOSE 8000
CMD ["bash", "devicetest/serve.sh"]
