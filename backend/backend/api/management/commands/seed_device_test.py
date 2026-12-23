"""Empty the device-test database and load the seed data the app's Maestro flows expect.

    DJANGO_SETTINGS_MODULE=backend.settings_devicetest python manage.py seed_device_test

Refuses to run with any other settings: it deletes every user, item, order and bag first.
What it creates is described in backend/devicetest.py.
"""
import json

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError


class Command(BaseCommand):
    help = "Reset the device-test database to the seed data (backend.settings_devicetest only)."

    def handle(self, *args, **options):
        if not getattr(settings, 'DEVICE_TEST', False):
            raise CommandError(
                "seed_device_test deletes every row. It only runs with "
                "DJANGO_SETTINGS_MODULE=backend.settings_devicetest."
            )
        from backend.devicetest import seed

        summary = seed()
        self.stdout.write(json.dumps(summary, indent=2))
