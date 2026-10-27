from typing import Any

from django.core.management.base import BaseCommand, CommandError

from shazlo.auth.deletion import sweep_pending_deletions


class Command(BaseCommand):
    help = (
        "Delete the Firebase user of every account that was deleted in Core but whose "
        "Firebase deletion is still pending. Safe to run repeatedly, for example every few minutes."
    )

    def add_arguments(self, parser: Any) -> None:
        parser.add_argument("--limit", type=int, default=100, help="most deletions per run")

    def handle(self, *args: Any, **options: Any) -> None:
        finished, still_pending = sweep_pending_deletions(limit=options["limit"])
        self.stdout.write(f"finished {finished}, still pending {still_pending}")
        if still_pending:
            raise CommandError(f"{still_pending} deletion(s) could not be finished; see the log")
