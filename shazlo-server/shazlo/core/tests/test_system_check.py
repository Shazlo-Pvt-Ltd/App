"""Django's own system checks, which pytest does not run but `migrate` and `runserver` do.

Without this, a configuration mistake (for example a model using GinIndex while
django.contrib.postgres is not installed) passes every test and then stops the server starting.
"""

from django.core.management import call_command


def test_the_system_checks_pass() -> None:
    call_command("check")
