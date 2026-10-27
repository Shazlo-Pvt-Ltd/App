import csv
from pathlib import Path
from typing import Any

from django.core.management.base import BaseCommand, CommandError

from shazlo.users.services import serviceable_pincodes_load

DEFAULT_FILE = Path(__file__).resolve().parents[2] / "data" / "ahmedabad_pincodes.csv"


class Command(BaseCommand):
    help = (
        "Make the pincodes in a CSV (columns: pincode, area) serviceable. Adds or reopens only; "
        "never closes a pincode. Safe to run repeatedly. Defaults to the Ahmedabad launch list."
    )

    def add_arguments(self, parser: Any) -> None:
        parser.add_argument("--file", type=Path, default=DEFAULT_FILE)

    def handle(self, *args: Any, **options: Any) -> None:
        path: Path = options["file"]
        if not path.is_file():
            raise CommandError(f"{path} does not exist")
        with path.open(encoding="utf-8", newline="") as handle:
            rows = [(row["pincode"], row.get("area") or "") for row in csv.DictReader(handle)]
        created, reopened = serviceable_pincodes_load(rows)
        self.stdout.write(f"{len(rows)} pincodes in the file: {created} added, {reopened} reopened")
