"""Copy the old backend's items into Core's catalog, from a copy of its database.

    export LEGACY_DATABASE_URL=postgres://...      a copy, never the live database
    manage.py import_legacy_items --dry-run        what would happen
    manage.py import_legacy_items --site MnS=https://www.example.com --left-out left-out.csv

Every item in the old database is either imported or left out with a reason, and the report says
how many. Items keep their id. It is all or nothing: if the products in Core are not what they
should be afterwards, nothing is kept. Safe to repeat: it brings over what changed, and leaves
alone what Core has decided since (a hidden product stays hidden, a vector made again stays).

The app shows an imported item only where SHOW_SCRAPED_PRODUCTS is on, and then at once if it has
a usable vector; the embedding sweep makes the others. They are photos of other shops' products:
keep them out of production (ADR 0005).
"""

import csv
import os
import uuid
from collections import Counter
from collections.abc import Iterator
from contextlib import closing
from pathlib import Path
from typing import Any

import psycopg
from django.conf import settings
from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db import transaction
from psycopg.types.json import set_json_loads

from shazlo.catalog.legacy_items import (
    LeftOut,
    NewItem,
    OldItem,
    convert,
    json_or_none,
    site_address,
)
from shazlo.catalog.models import CatalogItem, ProductEmbedding
from shazlo.integrations.modal import MODEL_VERSION, STAND_IN_VERSION

BATCH = 500  # an embedding is about 10 KB as JSON
# brand_id_id is Django's name for the old model's field "brand_id".
QUERY = (
    "SELECT item_id, title, store, price, price_value, gender, image_url, images, product_link,"
    " product_category, embedding, brand_id_id FROM api_item ORDER BY item_id"
)


class Command(BaseCommand):
    help = "Import the old backend's scraped items (LEGACY_DATABASE_URL: a copy of its database)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--dry-run", action="store_true", help="report only, write nothing")
        parser.add_argument(
            "--site",
            action="append",
            default=[],
            metavar="STORE=URL",
            help="the address of a store whose links were saved without it. Can be repeated",
        )
        parser.add_argument("--left-out", metavar="FILE", help="write the items left out, as CSV")

    def handle(self, *args: Any, **options: Any) -> None:
        sites = dict(self._site(given) for given in options["site"])
        self.left_out: list[tuple[OldItem, str]] = []
        self.notes: Counter[str] = Counter()
        self.done: Counter[str] = Counter()
        read: set[uuid.UUID] = set()
        with closing(_old_database()) as old, transaction.atomic():
            expected: dict[Any, tuple[object, ...]] = {}
            try:
                for row in _rows(old):
                    read.add(row.item_id)
                    try:
                        new = convert(row, sites)
                        self.done[_save(new)] += 1
                    except LeftOut as reason:
                        self.left_out.append((row, str(reason)))
                        continue
                    self.notes.update(new.notes)
                    expected[new.id] = _summary(new.fields)
            except psycopg.Error as error:
                raise CommandError(f"The old database: {error}") from error
            right = _count_right(expected)
            self._report(read, right, len(expected))
            if right != len(expected):
                raise CommandError("Core does not hold what it should. Nothing was kept.")
            if options["dry_run"]:
                transaction.set_rollback(True)
        if options["left_out"]:
            self._write_left_out(Path(options["left_out"]))
        if options["dry_run"]:
            self.stdout.write("Nothing was written: this was a dry run.")

    def _site(self, given: str) -> tuple[str, str]:
        store, _, url = given.partition("=")
        try:
            if not store.strip():
                raise ValueError("no store")
            return store.strip().casefold(), site_address(url)
        except ValueError:
            raise CommandError(f"--site {given}: write it as MnS=https://www.example.com") from None

    def _report(self, read: set[uuid.UUID], right: int, expected: int) -> None:
        write = self.stdout.write
        write(f"{len(read)} items in the old database")
        write(
            f"{expected} imported: {self.done['new']} new, {self.done['changed']} changed, "
            f"{self.done['same']} as they were"
        )
        for note, count in self.notes.most_common():
            write(f"  {count:>6}  {note}")
        write(f"{len(self.left_out)} left out")
        for reason, count in Counter(reason for _, reason in self.left_out).most_common():
            write(f"  {count:>6}  {reason}")
        if gone := len(_on_show() - read):
            write(f"{gone} approved in Core are not in the old database: hide them in the admin")
        write(f"{right} of {expected} are in Core as they should be")
        if not settings.SHOW_SCRAPED_PRODUCTS:
            write("The app does not show them: SHOW_SCRAPED_PRODUCTS is off")

    def _write_left_out(self, path: Path) -> None:
        with path.open("w", encoding="utf-8", newline="") as file:
            writer = csv.writer(file)
            writer.writerow(["item_id", "store", "title", "reason"])
            writer.writerows([r.item_id, r.store, r.title, why] for r, why in self.left_out)


def _old_database() -> psycopg.Connection[tuple[Any, ...]]:
    address = os.environ.get("LEGACY_DATABASE_URL", "").strip()
    if not address:
        raise CommandError("Set LEGACY_DATABASE_URL to a copy of the old backend's database.")
    try:
        old = psycopg.connect(address, connect_timeout=10)
    except psycopg.ProgrammingError:  # its message quotes the address, password included
        raise CommandError("LEGACY_DATABASE_URL is not a database address.") from None
    except psycopg.Error as error:
        raise CommandError(f"The old database: {error}") from None
    set_json_loads(json_or_none, old)
    old.read_only = True
    old.isolation_level = psycopg.IsolationLevel.REPEATABLE_READ
    return old


def _rows(old: psycopg.Connection[tuple[Any, ...]]) -> Iterator[OldItem]:
    with old.cursor(name="items") as cursor:  # read as we go, not all at once
        cursor.itersize = BATCH
        cursor.execute(QUERY)
        for row in cursor:
            yield OldItem(*row)


def _save(new: NewItem) -> str:
    """Write what differs. Returns "new", "changed" or "same"."""
    item = CatalogItem.objects.select_for_update().filter(pk=new.id).first()
    if item is None:
        item, outcome = CatalogItem(pk=new.id, status=CatalogItem.Status.APPROVED), "new"
    elif item.source != CatalogItem.Source.SCRAPED:
        raise LeftOut("the id belongs to a vendor's product in Core")
    else:
        outcome = "same"
    held = ProductEmbedding.objects.filter(pk=new.id).first()
    fits = held is not None and held.source_image_url == new.photo
    # A vector of this photo that Core made itself stays. One of the local stand-in's does not.
    take_vector = new.vector is not None and (
        held is None or not fits or held.model_version == STAND_IN_VERSION
    )
    fields = {
        **new.fields,
        "feed_eligible": (fits or take_vector) and item.status == CatalogItem.Status.APPROVED,
    }
    if outcome == "new" or any(getattr(item, name) != value for name, value in fields.items()):
        for name, value in fields.items():
            setattr(item, name, value)
        item.save()
        outcome = outcome if outcome == "new" else "changed"
    if take_vector:
        ProductEmbedding.objects.update_or_create(
            product=item,
            defaults={
                "embedding": new.vector,
                "model_version": MODEL_VERSION,  # the same service made the old ones
                "source_image_url": new.photo,
            },
        )
    return outcome


def _on_show() -> set[uuid.UUID]:
    shown = CatalogItem.objects.filter(
        source=CatalogItem.Source.SCRAPED, status=CatalogItem.Status.APPROVED
    )
    return set(shown.values_list("pk", flat=True))


SUMMARY = ("title", "brand_name", "category_slug", "gender", "min_price_paise", "external_url")


def _summary(fields: dict[str, Any]) -> tuple[object, ...]:
    return (*(fields[name] for name in SUMMARY), [image["url"] for image in fields["images"]])


def _count_right(expected: dict[Any, tuple[object, ...]]) -> int:
    """Reads the products back and counts the ones that are what they should be."""
    rows = CatalogItem.objects.filter(pk__in=list(expected)).values("pk", "images", *SUMMARY)
    return sum(_summary(row) == expected[row["pk"]] for row in rows.iterator())
