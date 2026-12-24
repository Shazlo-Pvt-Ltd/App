import json
from dataclasses import asdict
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError, CommandParser

from shazlo.feed import benchmark


class Command(BaseCommand):
    help = (
        "Simulate shoppers on a synthetic catalog to check the feed learns, and time the feed "
        "and swipe paths. Everything is rolled back. Run it against a local database."
    )

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--catalog-size", type=int, default=2000)
        parser.add_argument("--categories", type=int, default=6)
        parser.add_argument("--users", type=int, default=20)
        parser.add_argument("--rounds", type=int, default=8)
        parser.add_argument("--feed-calls", type=int, default=100)
        parser.add_argument("--seed", type=int, default=1)
        parser.add_argument("--json", action="store_true", help="print the report as JSON")
        parser.add_argument(
            "--allow-non-debug",
            action="store_true",
            help="run even when DEBUG is off (it loads the database; never do this in production)",
        )

    def handle(self, *args: object, **options: Any) -> None:
        if not settings.DEBUG and not options["allow_non_debug"]:
            raise CommandError("Refusing to benchmark with DEBUG off. Pass --allow-non-debug.")
        if not settings.SHOW_SCRAPED_PRODUCTS:
            raise CommandError("Its products are scraped ones: set SHOW_SCRAPED_PRODUCTS=true.")
        report = benchmark.run(
            catalog_size=options["catalog_size"],
            categories=options["categories"],
            users=options["users"],
            rounds=options["rounds"],
            feed_calls=options["feed_calls"],
            seed=options["seed"],
        )
        if options["json"]:
            self.stdout.write(json.dumps(asdict(report), indent=2))
            return
        self.stdout.write(_table(report))


def _table(report: benchmark.Report) -> str:
    rates = "  ".join(f"{r:.2f}" for r in report.hit_rate_by_round)
    lines = [
        f"catalog {report.catalog_size} products, {report.categories} categories, "
        f"{report.users} shoppers",
        f"hit rate by round (chance {report.random_baseline:.2f}, ceiling about 0.70+):",
        f"  {rates}",
        "",
        f"{'':14}{'calls':>7}{'p50 ms':>9}{'p95 ms':>9}{'p99 ms':>9}",
    ]
    for name, row in (
        ("feed (new)", report.feed_cold),
        ("feed (taste)", report.feed_warm),
        ("swipe", report.swipe),
        ("catalog mean", report.catalog_mean),
    ):
        lines.append(
            f"{name:14}{row.count:>7}{row.p50_ms:>9.1f}{row.p95_ms:>9.1f}{row.p99_ms:>9.1f}"
        )
    return "\n".join(lines)
