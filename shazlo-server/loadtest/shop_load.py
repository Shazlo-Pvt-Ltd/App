"""Load test for the feed and checkout: how many shoppers can this server take?

Each simulated shopper uses the app as a person does: gets ten cards, swipes one about every second
and a half (sent in batches of five, as the app does), opens one in five, and now and then buys
something with cash on delivery. The number of shoppers goes up in steps. Then comes the hardest
case for checkout: hundreds of people buying the last pieces of one product at the same moment.

Afterwards it counts: no piece may have been sold twice, and every reservation must have an order.

Run from the shazlo-server folder with Postgres and both Redis instances up (`make up`):

    uv run python loadtest/shop_load.py
    uv run python loadtest/shop_load.py --shoppers 50,200 --seconds 30 --products 10000

It starts Core itself, as production runs it, and Locust through `uvx`. Everything shares this
machine: the numbers say what one such machine does, and are for comparing changes.
"""

import argparse
import csv
import json
import os
import random
import shutil
import subprocess
import sys
import tempfile
import threading
import uuid
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from loadtest.harness import (
    ROOT,
    create_database,
    document_ids,
    environment,
    flush_redis,
    running,
    start_key_server,
)

LOCUST = ["uvx", "--from", "locust==2.48.0", "locust"]
FEED_BUDGET_MS = 800  # docs/architecture.md, 9.1
CATEGORIES = ["Kurta", "Saree", "Lehenga", "Dress", "Shirt", "Jacket"]
SIZES = ["S", "M", "L"]
VENDORS = 20
PLENTY = 100_000
LAST_ONES = 20
PINCODE = "302001"


# --- what is for sale, and to whom ---------------------------------------------------------------


def seed(products: int, people: int) -> dict[str, Any]:
    """Fill the database. Returns what the shoppers need to know."""
    import django

    django.setup()
    from django.core.management import call_command

    from shazlo.auth.tests import firebase_support as fb
    from shazlo.users.models import Address, ServiceablePincode, User, UserProfile

    call_command("migrate", verbosity=0)
    ServiceablePincode.objects.create(pincode=PINCODE, area="Jaipur")
    last_ones = seed_catalog(products)
    users = [
        User(username=f"load-{n}", external_auth_id=f"load-uid-{n}", email=f"load{n}@example.com")
        for n in range(people)
    ]
    User.objects.bulk_create(users, batch_size=500)
    UserProfile.objects.bulk_create([UserProfile(user=user) for user in users], batch_size=500)
    addresses = [
        Address(
            user=user,
            recipient_name="Load Test",
            phone="+919000000000",
            line1="1 MI Road",
            city="Jaipur",
            state="Rajasthan",
            pincode=PINCODE,
            is_default=True,
        )
        for user in users
    ]
    Address.objects.bulk_create(addresses, batch_size=500)
    return {
        "documents": document_ids(),
        "categories": CATEGORIES,
        "last_ones": last_ones,
        "people": [
            {
                "token": fb.mint(
                    uid=user.external_auth_id, provider="google.com", email=user.email
                ),
                "address": str(address.pk),
            }
            for user, address in zip(users, addresses, strict=True)
        ],
    }


def seed_catalog(size: int) -> str:
    """Products with photos' vectors in six groups, as real categories are. Returns the variant of
    which there are only a few."""
    from shazlo.catalog.models import (
        EMBEDDING_DIMENSIONS,
        CatalogItem,
        ProductEmbedding,
        VariantStock,
    )
    from shazlo.orders.models import Inventory

    rng = random.Random(1)  # noqa: S311  # the same catalog every run
    centres = [[rng.gauss(0, 1) for _ in range(EMBEDDING_DIMENSIONS)] for _ in CATEGORIES]
    vendors = [uuid.UUID(int=rng.getrandbits(128), version=4) for _ in range(VENDORS)]
    items, embeddings, stock = [], [], []
    for n in range(size):
        group = n % len(CATEGORIES)
        price = rng.randrange(499, 5000, 50) * 100
        ids = [uuid.UUID(int=rng.getrandbits(128), version=4) for _ in SIZES]
        item = CatalogItem(
            source=CatalogItem.Source.VENDOR,
            vendor_id=vendors[n % VENDORS],
            vendor_name=f"Vendor {n % VENDORS}",
            commission_bps=1500,
            title=f"Cotton {CATEGORIES[group]} {n}",
            description="For the load test. " * 20,
            category_slug=f"cat-{group}",
            category_name=f"{CATEGORIES[group]}s",
            gender=CatalogItem.Gender.WOMEN,
            fabric="cotton",
            min_price_paise=price,
            max_price_paise=price,
            images=[
                {"url": f"https://img.example.test/{n}-{p}.jpg", "position": p} for p in range(4)
            ],
            variants=[
                {"id": str(i), "size": s, "color": "Red", "price_paise": price, "mrp_paise": price}
                for i, s in zip(ids, SIZES, strict=True)
            ],
            returnable=True,
            return_window_days=7,
            status=CatalogItem.Status.APPROVED,
            feed_eligible=True,
        )
        items.append(item)
        embeddings.append(
            ProductEmbedding(
                product=item,
                embedding=[c + rng.gauss(0, 0.7) for c in centres[group]],
                model_version="loadtest",
                source_image_url=item.images[0]["url"],
            )
        )
        stock += [
            Inventory(variant_id=i, product=item, vendor_id=vendors[n % VENDORS], on_hand=PLENTY)
            for i in ids
        ]
    stock[0].on_hand = LAST_ONES
    for_sale = [
        VariantStock(variant_id=row.variant_id, product_id=row.product_id, in_stock=True)
        for row in stock
    ]
    CatalogItem.objects.bulk_create(items, batch_size=500)
    ProductEmbedding.objects.bulk_create(embeddings, batch_size=500)
    Inventory.objects.bulk_create(stock, batch_size=1000)
    VariantStock.objects.bulk_create(for_sale, batch_size=1000)
    return str(stock[0].variant_id)


# --- one step ------------------------------------------------------------------------------------


@dataclass
class Step:
    name: str
    rows: list[dict[str, str]]  # Locust's statistics, one per operation and "Aggregated"
    failures: list[str]
    memory_mb: int  # the most the web processes used together

    def row(self, operation: str) -> dict[str, str] | None:
        return next((row for row in self.rows if row["Name"] == operation), None)

    def p95(self, operation: str) -> float | None:
        row = self.row(operation)
        return float(row["95%"]) if row and row["95%"] not in ("", "N/A") else None


@dataclass
class Memory:
    """Samples how much memory a process and its children use, until it is told to stop."""

    pid: int
    peak_mb: int = 0
    _done: threading.Event = field(default_factory=threading.Event)

    def __enter__(self) -> "Memory":
        self._thread = threading.Thread(target=self._watch, daemon=True)
        self._thread.start()
        return self

    def __exit__(self, *_: object) -> None:
        self._done.set()
        self._thread.join()

    def _watch(self) -> None:
        while not self._done.wait(1):
            listing = subprocess.run(  # noqa: S603
                ["ps", "-A", "-o", "pid=,ppid=,rss="],  # noqa: S607
                capture_output=True,
                text=True,
            ).stdout
            rows = [[int(cell) for cell in line.split()] for line in listing.splitlines()]
            used = sum(rss for pid, parent, rss in rows if self.pid in (pid, parent))
            self.peak_mb = max(self.peak_mb, used // 1024)


def run_step(
    name: str, behaviour: str, people: int, seconds: float, base: str, setup: Path, server: int
) -> Step:
    processes = json.loads(setup.read_text("utf-8"))["processes"]
    prefix = setup.parent / name.replace(" ", "-")
    command = [*LOCUST, "-f", "loadtest/locustfile.py", behaviour, "--headless", "--host", base]
    command += ["--users", str(people), "--spawn-rate", str(max(people / 5, 1))]
    command += ["--run-time", f"{seconds + 5:.0f}s", "--reset-stats", "--stop-timeout", "10"]
    command += ["--csv", str(prefix), "--only-summary", "--loglevel", "ERROR"]
    if behaviour == "LastOnes":
        command.remove("--reset-stats")  # everything happens while people arrive
        command[command.index("--spawn-rate") + 1] = str(people)
    if processes > 1:
        command += ["--processes", str(processes)]
    with Memory(server) as memory:
        done = subprocess.run(  # noqa: S603
            command,
            cwd=ROOT,
            env={**os.environ, "SHOP_SETUP": str(setup)},
            capture_output=True,
            text=True,
        )
    try:
        with open(f"{prefix}_stats.csv", encoding="utf-8") as file:
            rows = list(csv.DictReader(file))
    except FileNotFoundError:
        raise SystemExit(f"Locust did not run:\n{done.stderr[-2000:]}") from None
    with open(f"{prefix}_failures.csv", encoding="utf-8") as file:
        failures = [f"{r['Occurrences']} x {r['Name']}: {r['Error']}" for r in csv.DictReader(file)]
    return Step(name, rows, failures, memory.peak_mb)


# --- what came of it -----------------------------------------------------------------------------


def count_everything(last_ones: str) -> tuple[list[str], str]:
    """What must be true whatever the load: returns the broken promises and a summary."""
    from shazlo.orders.models import CheckoutAttempt, Inventory, Order, OrderItem, OutboxEvent

    sold: Counter[uuid.UUID] = Counter()
    for variant, quantity in OrderItem.objects.values_list("variant_id", "quantity"):
        sold[variant] += quantity
    broken = []
    for row in Inventory.objects.exclude(reserved=0, variant_id__in=list(sold)):
        if row.reserved != sold[row.variant_id]:
            broken.append(f"{row.variant_id}: {row.reserved} reserved, {sold[row.variant_id]} sold")
    if sold[uuid.UUID(last_ones)] != LAST_ONES:
        broken.append(f"{sold[uuid.UUID(last_ones)]} of the last {LAST_ONES} were sold")
    orders = Order.objects.count()
    confirmed = CheckoutAttempt.objects.filter(status="committed").count()
    if orders != confirmed:  # one vendor in each cart, so one order for each checkout
        broken.append(f"{orders} orders for {confirmed} finished checkouts")
    events = OutboxEvent.objects.filter(type="order.placed").count()
    if events != orders:
        broken.append(f"{events} order.placed events for {orders} orders")
    return broken, f"{orders} orders, {sum(sold.values())} pieces, {events} events for the vendors"


def report(steps: list[Step]) -> str:
    operations = ["Feed", "SwipeEventsRecord", "ProductDetails", "CartAdd", "CheckoutStart"]
    operations.append("CheckoutConfirm")
    heads = [
        "Step",
        "Requests/s",
        "Failed",
        "Feed p50",
        *(f"{name} p95" for name in operations),
        "Web memory",
    ]
    lines = ["| " + " | ".join(heads) + " |", "| --- " * len(heads) + "|"]
    for step in steps:
        total = step.row("Aggregated") or {}
        cells = [step.name, f"{float(total['Requests/s']):.0f}", total["Failure Count"]]
        feed = step.row("Feed")
        cells.append(f"{float(feed['50%']):.0f} ms" if feed else "-")
        for name in operations:
            value = step.p95(name)
            cells.append("-" if value is None else f"{value:.0f} ms")
        lines.append("| " + " | ".join([*cells, f"{step.memory_mb} MB"]) + " |")
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument(
        "--shoppers",
        type=lambda text: [int(part) for part in text.split(",")],
        default=[50, 100],
        help="shoppers at the same time, one step for each (50,100)",
    )
    parser.add_argument("--seconds", type=float, default=20, help="how long each step runs")
    parser.add_argument("--rush", type=int, default=200, help="people after the last pieces")
    parser.add_argument("--products", type=int, default=2000)
    parser.add_argument("--workers", type=int, default=2, help="web processes (production: 2)")
    parser.add_argument("--port", type=int, default=8766)
    args = parser.parse_args()
    if shutil.which("uvx") is None:
        raise SystemExit("uvx is not on the PATH; install uv")

    from shazlo.auth.tests import firebase_support as fb

    key_server, key_port = start_key_server({"kid-1": fb.certificate_pem()})
    env = environment(key_port, fb.PROJECT_ID)  # the audience the test tokens are minted for
    os.environ.update(env)
    create_database()
    flush_redis()
    people = max([*args.shoppers, args.rush])
    print(f"seeding {args.products} products and {people} people...", flush=True)
    setup = seed(args.products, people)
    # Locust shares the machine; half the CPUs, and one process where it cannot fork.
    setup["processes"] = 1 if os.name == "nt" else max((os.cpu_count() or 2) // 2, 1)
    steps = []
    try:
        with (
            tempfile.TemporaryDirectory() as folder,
            running(env, args.port, args.workers) as server,
        ):
            file = Path(folder) / "setup.json"
            file.write_text(json.dumps(setup), "utf-8")
            base = f"http://127.0.0.1:{args.port}"
            plan = [(f"{n} shoppers", "Shopper", n, args.seconds) for n in args.shoppers]
            plan.append((f"{args.rush} after the last {LAST_ONES}", "LastOnes", args.rush, 10))
            for name, behaviour, number, seconds in plan:
                step = run_step(name, behaviour, number, seconds, base, file, server.pid)
                steps.append(step)
                print(f"  {name}: feed p95 {step.p95('Feed') or '-'} ms", flush=True)
        broken, summary = count_everything(setup["last_ones"])
    finally:
        key_server.shutdown()
        flush_redis()
    print(f"\n{args.products} products, {args.workers} web processes, {os.cpu_count()} CPUs shared")
    print(report(steps))
    print(f"\nSold: {summary}")
    failures = [f"{step.name}: {failure}" for step in steps for failure in step.failures]
    late = [s.name for s in steps if (s.p95("Feed") or 0) > FEED_BUDGET_MS]
    if late:
        print(f"Feed over {FEED_BUDGET_MS} ms: {', '.join(late)}")
    for problem in [*failures, *broken]:
        print(f"PROBLEM  {problem}")
    return 1 if failures or broken else 0


if __name__ == "__main__":
    sys.exit(main())
