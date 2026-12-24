import uuid
from typing import Any

from django.core.management.base import BaseCommand, CommandError

from shazlo.auth.services import delete_accounts
from shazlo.core.exceptions import ApplicationError


class Command(BaseCommand):
    help = (
        "Delete these accounts, as if each person had done it in the app. For people who had "
        "deleted theirs and came back with a restored backup (docs/runbooks/backup.md). "
        "Safe to repeat."
    )

    def add_arguments(self, parser: Any) -> None:
        parser.add_argument("user_ids", nargs="+", type=uuid.UUID, metavar="user-id")

    def handle(self, *args: Any, **options: Any) -> None:
        ids = list(dict.fromkeys(options["user_ids"]))
        try:
            deleted = delete_accounts(ids)
        except ApplicationError as error:
            raise CommandError(f"Nobody was deleted: {error}") from error
        self.stdout.write(f"{deleted} deleted, {len(ids) - deleted} already were")
