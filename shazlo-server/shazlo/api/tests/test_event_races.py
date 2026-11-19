"""Events about the same product, arriving at the same moment.

Two things need a lock that the rows themselves cannot give. An unpublish and an older publish for
a product Core has not seen would each look, find nothing, and each write: the product would be
left on sale. Two products claiming the same new variant id would each pass the "no other product
holds it" check, because neither can see the other's uncommitted row.

The tests are in the API tests because they use real threads and connections (see
shazlo/orders/tests/parallel.py), which the catalog's own tests may not import.
"""

import threading
import time
import uuid
from typing import Any

import pytest
from django.db import connection, transaction

from shazlo.catalog import events
from shazlo.catalog.events import event_receive
from shazlo.catalog.models import CatalogItem, VendorState
from shazlo.catalog.tests.test_events import PRODUCT_ID, VENDOR_ID, envelope, published
from shazlo.core.exceptions import ApplicationError
from shazlo.orders.tests.parallel import in_parallel

pytestmark = pytest.mark.django_db(transaction=True)

OTHER_PRODUCT = uuid.UUID("44444444-4444-4444-4444-444444444444")


def on_sale() -> bool:
    return CatalogItem.objects.filter(pk=PRODUCT_ID, status="approved").exists()


def one_variant(variant_id: uuid.UUID | None = None) -> dict[str, Any]:
    return {
        "variant_id": str(variant_id or uuid.uuid4()),
        "size": "M",
        "color": "Red",
        "price_paise": 100,
        "mrp_paise": 100,
    }


# --- one product, new or not ------------------------------------------------------------------


def test_events_about_one_product_wait_for_each_other_but_other_products_do_not() -> None:
    """The unseen-product case has no row to lock, so the handlers serialise on the product id.
    One thread holds that lock; an event for the same product must wait for it, an event for
    another product must not."""
    holding = threading.Event()
    release = threading.Event()
    done: dict[str, float] = {}

    def holder() -> None:
        try:
            with transaction.atomic():
                events._lock_product(PRODUCT_ID)
                holding.set()
                release.wait(timeout=20)
        finally:
            connection.close()

    def deliver(name: str, event: dict[str, Any]) -> None:
        try:
            event_receive(event)
            done[name] = time.monotonic()
        finally:
            connection.close()

    thread = threading.Thread(target=holder)
    thread.start()
    assert holding.wait(timeout=20)
    same = threading.Thread(target=deliver, args=("same", envelope(published(version=1))))
    other_published = published(version=1, product_id=str(uuid.uuid4()), variants=[])
    other = threading.Thread(target=deliver, args=("other", envelope(other_published)))
    same.start()
    other.start()
    other.join(timeout=20)
    time.sleep(0.5)
    assert "other" in done, "an event about another product must not wait"
    assert "same" not in done, "an event about the same product must wait for the lock"
    released_at = time.monotonic()
    release.set()
    same.join(timeout=20)
    thread.join(timeout=20)
    assert done["same"] >= released_at
    assert on_sale()


@pytest.mark.parametrize("round_number", range(5))
def test_an_unpublish_racing_an_older_publish_for_a_new_product_never_leaves_it_on_sale(
    round_number: int,
) -> None:
    product = uuid.uuid4()
    gone = envelope(
        {"product_id": str(product), "reason": "archived", "version": 4}, "product.unpublished"
    )
    came = envelope(published(product_id=str(product), version=3))

    results = in_parallel([lambda: event_receive(came), lambda: event_receive(gone)])

    assert not any(isinstance(r, BaseException) for r in results), results
    assert not CatalogItem.objects.filter(pk=product, status="approved").exists()


# --- one new variant, two products ------------------------------------------------------------


def test_a_product_taking_on_new_variants_waits_for_the_claims_lock() -> None:
    """Two products claiming the same new variant at once would both pass the check, since neither
    sees the other's uncommitted row. Events that add variants serialise on one lock; a product
    that only changes its title or price does not take it. (Products of one vendor also queue on
    the vendor's row, so the update here is another vendor's: it must not wait for the claims.)"""
    elsewhere = published(
        product_id=str(uuid.uuid4()), vendor_id=str(uuid.uuid4()), variants=[one_variant()]
    )
    event_receive(envelope(elsewhere))
    holding, release = threading.Event(), threading.Event()
    done: dict[str, float] = {}

    def holder() -> None:
        try:
            with transaction.atomic():
                events._lock_variant_claims()
                holding.set()
                release.wait(timeout=20)
        finally:
            connection.close()

    def deliver(name: str, event: dict[str, Any]) -> None:
        try:
            event_receive(event)
            done[name] = time.monotonic()
        finally:
            connection.close()

    thread = threading.Thread(target=holder)
    thread.start()
    assert holding.wait(timeout=20)
    claims_new = envelope(published(product_id=str(OTHER_PRODUCT), variants=[one_variant()]))
    same_variants = envelope(elsewhere | {"title": "Cheaper", "version": 2})
    new_one = threading.Thread(target=deliver, args=("new variant", claims_new))
    unchanged = threading.Thread(target=deliver, args=("no new variant", same_variants))
    new_one.start()
    unchanged.start()
    unchanged.join(timeout=20)
    time.sleep(0.5)
    assert "no new variant" in done, "an update that claims nothing new must not wait"
    assert "new variant" not in done, "claiming a new variant must wait for the lock"
    release.set()
    new_one.join(timeout=20)
    thread.join(timeout=20)
    assert "new variant" in done


@pytest.mark.parametrize("round_number", range(4))
def test_two_products_claiming_the_same_new_variant_at_once_cannot_both_get_it(
    round_number: int,
) -> None:
    shared = uuid.uuid4()
    first, second = uuid.uuid4(), uuid.uuid4()

    def claim(product: uuid.UUID) -> str:
        # different vendors, so only the claims lock stands between them (one vendor's events
        # would queue on the vendor's row anyway)
        mine = published(
            product_id=str(product), vendor_id=str(uuid.uuid4()), variants=[one_variant(shared)]
        )
        return event_receive(envelope(mine))

    results = in_parallel([lambda: claim(first), lambda: claim(second)])

    assert sum(1 for r in results if r == "accepted") == 1, results
    losers = [r for r in results if r != "accepted"]
    assert all(isinstance(r, ApplicationError) for r in losers), results
    holders = CatalogItem.objects.filter(variants__contains=[{"id": str(shared)}]).count()
    assert holders == 1


# --- a commission change and a publish --------------------------------------------------------
#
# A product carries a copy of its vendor's commission rate. A publish used to read the rate
# without a lock: a vendor.commission_changed that committed between that read and the INSERT of
# a NEW product could not see the uncommitted product when it updated "all the vendor's
# products", so the product kept the old rate for ever (checkout then refuses a vendor whose lines
# carry different rates). A publish now takes the vendor's row lock first, so the two queue.


def commission_event(bps: int, version: int) -> dict[str, Any]:
    return envelope(
        {
            "vendor_id": str(VENDOR_ID),
            "commission_bps": bps,
            "effective_from": "2026-11-12T09:30:00+00:00",
            "version": version,
        },
        "vendor.commission_changed",
    )


def test_a_commission_change_racing_a_first_publish_cannot_leave_the_old_rate_on_the_product(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    real = events._commission_for
    read, go = threading.Event(), threading.Event()

    def slow(vendor_id: uuid.UUID, rate: int) -> int:
        """Read the rate, then stop: the window in which the change used to slip through."""
        found = real(vendor_id, rate)
        read.set()
        go.wait(20)
        return found

    monkeypatch.setattr(events, "_commission_for", slow)
    problems: list[BaseException] = []

    def deliver(event: dict[str, Any]) -> None:
        try:
            event_receive(event)
        except BaseException as error:  # noqa: BLE001 - the test inspects what happened
            problems.append(error)
        finally:
            connection.close()

    publisher = threading.Thread(
        target=deliver, args=(envelope(published(version=1, commission_bps=1500)),)
    )
    publisher.start()
    assert read.wait(15)
    changer = threading.Thread(target=deliver, args=(commission_event(2000, 1),))
    changer.start()
    changer.join(timeout=2)
    queued_behind_the_publish = changer.is_alive()
    go.set()
    publisher.join(timeout=20)
    changer.join(timeout=20)

    assert queued_behind_the_publish, "the change ran while the publish was between read and write"
    assert not problems, problems
    item = CatalogItem.objects.get(pk=PRODUCT_ID)
    assert VendorState.objects.get(pk=VENDOR_ID).commission_bps == 2000
    assert item.commission_bps == 2000  # the change reached the product the publish created


def test_a_publish_waits_for_a_commission_change_that_holds_the_vendor_and_reads_its_rate(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The other order: the change goes first, the publish queues behind it and then reads the new
    rate. A publish for another vendor does not wait."""
    holding, release = threading.Event(), threading.Event()
    done: dict[str, float] = {}

    def holder() -> None:
        try:
            with transaction.atomic():
                events._locked_vendor_state(VENDOR_ID)
                holding.set()
                release.wait(timeout=20)
                VendorState.objects.filter(pk=VENDOR_ID).update(commission_bps=2000)
        finally:
            connection.close()

    def deliver(name: str, event: dict[str, Any]) -> None:
        try:
            event_receive(event)
            done[name] = time.monotonic()
        finally:
            connection.close()

    thread = threading.Thread(target=holder)
    thread.start()
    assert holding.wait(timeout=20)
    same = envelope(published(version=1, commission_bps=1500))
    other_vendor = envelope(
        published(
            version=1,
            product_id=str(uuid.uuid4()),
            vendor_id=str(uuid.uuid4()),
            variants=[],
            commission_bps=1500,
        )
    )
    waiting = threading.Thread(target=deliver, args=("same vendor", same))
    free = threading.Thread(target=deliver, args=("other vendor", other_vendor))
    waiting.start()
    free.start()
    free.join(timeout=20)
    time.sleep(0.5)
    assert "other vendor" in done, "a publish for another vendor must not wait"
    assert "same vendor" not in done, "a publish for this vendor must queue behind the lock"
    release.set()
    waiting.join(timeout=20)
    thread.join(timeout=20)
    assert CatalogItem.objects.get(pk=PRODUCT_ID).commission_bps == 2000  # read after the change
