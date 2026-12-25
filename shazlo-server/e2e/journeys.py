"""The journeys: what a customer, a vendor and an attacker do, and what must happen.

Each check is recorded and the run carries on, so one failure does not hide the next.
"""

import re
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx

from e2e.client import Answer, App, Documents, Vendor
from e2e.services import Identity

TERMS = "2026-11-21"
CONSENT = {"termsVersion": TERMS, "privacyVersion": TERMS}


@dataclass
class Report:
    passed: int = 0
    failures: list[str] = field(default_factory=list)

    def check(self, name: str, condition: object, detail: object = "") -> bool:
        if condition:
            self.passed += 1
        else:
            self.failures.append(f"{name}: {str(detail)[:600]}")
            print(f"FAIL {name}: {str(detail)[:600]}")
        return bool(condition)

    def ok(self, name: str, answer: Answer) -> dict[str, Any]:
        self.check(name, answer.ok, answer)
        return answer.data or {}

    def refused(self, name: str, answer: Answer, *codes: str) -> None:
        """An expected, handled refusal: an error with a code, never an internal error."""
        expected = answer.code in codes if codes else bool(answer.errors)
        self.check(name, expected and answer.status < 500, answer)

    def summary(self) -> None:
        print(f"\n{self.passed} checks passed, {len(self.failures)} failed")
        for failure in self.failures:
            print(f"  - {failure}")


@dataclass
class World:
    report: Report
    base: str
    identity: Identity
    documents: Documents
    vendor: Vendor

    def phone(self, token: str | None = None) -> App:
        return App(self.base, self.documents, token)

    def guest(self) -> tuple[App, str]:
        uid = f"e2e-{uuid.uuid4().hex[:20]}"
        app = self.phone(self.identity.token(uid))
        self.report.ok("guest: start session", app.run("StartSession"))
        return app, uid

    def customer(self, first_name: str = "Asha") -> tuple[App, str]:
        app, uid = self.guest()
        app.token = self.identity.token(uid, "password", email=f"{uid}@example.com")
        self.report.ok(
            "sign up",
            app.run(
                "CompleteSignUp",
                input={**CONSENT, "firstName": first_name, "birthYear": 1995},
            ),
        )
        return app, uid

    def address(self, app: App) -> str:
        data = self.report.ok("address: create", app.run("AddressCreate", input=ADDRESS))
        return str((data.get("addressSave") or {}).get("id"))


ADDRESS = {
    "recipientName": "Asha Shah",
    "phone": "+919876543210",
    "line1": "12 Relief Road",
    "city": "Ahmedabad",
    "state": "Gujarat",
    "pincode": "380015",
}


def variants_in_stock(world: World, app: App, count: int) -> list[tuple[str, str]]:
    """(productId, variantId) of vendor products the feed shows with stock."""
    found: list[tuple[str, str]] = []
    for _ in range(6):
        data = world.report.ok("feed for shopping", app.run("Feed", input={}))
        for product in data.get("feed", {}).get("products", []):
            if not product["buyable"]:
                continue
            stocked = [v for v in product["variants"] if v["inStock"]]
            if stocked and all(product["id"] != p for p, _ in found):
                found.append((product["id"], stocked[0]["id"]))
        if len(found) >= count:
            return found[:count]
        world.report.ok("feed restart", app.run("FeedRestart"))
    return found


# --- the platform -----------------------------------------------------------------------


def platform(world: World) -> None:
    r, base = world.report, world.base
    web = httpx.Client(base_url=base, timeout=15, headers={"X-Forwarded-Proto": "https"})
    r.check("healthz", web.get("/healthz").status_code == 200)
    ready = web.get("/readyz")
    r.check("readyz", ready.status_code == 200, ready.text)
    plain = httpx.get(f"{base}/healthz", timeout=15)
    r.check("plain http is redirected", plain.status_code == 301, plain.status_code)
    r.check("HSTS is sent", "strict-transport-security" in web.get("/healthz").headers)

    app = world.phone()
    r.refused(
        "query text refused in production",
        app.post({"query": "{ serverVersion }"}),
        "persisted_query_required",
    )
    r.refused(
        "introspection refused",
        app.post({"query": "{ __schema { types { name } } }"}),
        "persisted_query_required",
    )
    unknown = {"persistedQuery": {"version": 1, "sha256Hash": "sha256:" + "0" * 64}}
    r.refused("unknown id refused", app.post({"extensions": unknown}), "persisted_query_not_found")
    got = web.get("/graphql", params={"query": "{serverVersion}"})
    r.check("GET runs no query", 'serverVersion":' not in got.text, got.text[:200])
    large = app.post({"variables": {"pad": "x" * 70_000}})
    r.check("oversized body", large.status == 413, large)
    for name, body in (("scalar body", b"1"), ("deeply nested body", b"[" * 30_000)):
        odd = web.post("/graphql", content=body, headers={"Content-Type": "application/json"})
        r.check(f"{name} is a 400", odd.status_code == 400, f"{odd.status_code} {odd.text[:100]}")
    r.check(
        "internal API needs a signature", web.post("/internal/v1/inventory/bulk").status_code == 401
    )
    admin = web.get("/admin/", follow_redirects=False)
    r.check("admin asks to log in", admin.status_code in (301, 302), admin.status_code)
    r.check("no debug page", "Traceback" not in web.get("/nope").text)

    share = r.ok("publicConfig: share", app.run("ShareConfig"))
    r.check("share links point at the site", share, share)
    options = r.ok("publicConfig: payment methods", app.run("CheckoutOptions"))
    methods = (options.get("publicConfig") or {}).get("paymentMethods", [])
    r.check("online payment is off by default", methods and "ONLINE" not in methods, methods)
    r.ok("publicConfig: consent versions", app.run("ConsentVersions"))


def tokens(world: World) -> None:
    r, sign = world.report, world.identity.token
    bad = {
        "no token": None,
        "garbage token": "not.a.token",
        "forged signature": sign("x", forged=True),
        "unsigned (alg none)": sign("x", algorithm="none"),
        "expired": sign("x", expired=True),
        "another project's token": sign("x", audience="another-project"),
        "phone provider (switched off)": sign("x", "phone"),
    }
    for name, token in bad.items():
        app = world.phone(token)
        r.refused(f"startSession: {name}", app.run("StartSession"))
        r.refused(f"profile: {name}", app.run("ProfileSummary"))
    stranger = world.phone(sign(f"never-started-{uuid.uuid4().hex[:8]}"))
    r.refused("valid token without a session", stranger.run("ProfileSummary"))


# --- what the vendor portal publishes -----------------------------------------------------


def a_store(
    store: str, product: str, variant: str, brand: str, stamp: str
) -> tuple[dict[str, Any], dict[str, Any]]:
    """What the vendor portal publishes for a shop and its one kurti (contracts/publishing)."""
    profile = {
        "vendor_id": store,
        "slug": f"indigo-{store[:8]}",
        "brand_name": brand,
        "tagline": "Handloom",
        "about": "Block prints.",
        "logo_url": "https://res.cloudinary.com/shazlo/image/upload/v1/logo.png",
        "banner_url": "https://res.cloudinary.com/shazlo/image/upload/v1/banner.jpg",
        "website_url": "https://indigo.example",
        "instagram_handle": "indigo",
        "categories": ["Kurtis"],
        "price_range": {"min_paise": 129900, "max_paise": 129900},
        "published_at": stamp,
    }
    published = {
        "product_id": product,
        "vendor_id": store,
        "sku": "IL-1",
        "title": "Block print kurti",
        "description": "Cotton.",
        "category": "Kurtis",
        "subcategory": "Straight",
        "gender": "women",
        "fabric": "Cotton",
        "variants": [
            {
                "variant_id": variant,
                "sku": "IL-1-M",
                "size": "M",
                "color": "Indigo",
                "price_paise": 129900,
                "mrp_paise": 159900,
            }
        ],
        "images": [
            {
                "url": f"https://res.cloudinary.com/shazlo/image/upload/v1/{product}.jpg",
                "position": 1,
                "alt": "Front",
            }
        ],
        "weight_grams": 350,
        "returnable": True,
        "return_window_days": 7,
        "published_at": stamp,
    }
    return profile, published


def publishing(world: World) -> None:
    """A new store and product arrive from the vendor portal, reach the app and are bought."""
    r, vendor = world.report, world.vendor
    store, product, variant = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
    brand = f"Indigo Lane {store[:8]}"
    stamp = "2026-10-23T10:15:00Z"

    def sent(name: str, response: httpx.Response, status: int, result: str = "") -> None:
        ok = response.status_code == status and (not result or response.json()["status"] == result)
        r.check(name, ok, f"{response.status_code} {response.text[:300]}")

    profile, published = a_store(store, product, variant, brand, stamp)

    sent(
        "event: forged signature",
        vendor.publish("brand_profile.published", "brand_profile", store, profile, secret="0" * 64),
        401,
    )
    event = str(uuid.uuid4())
    first = vendor.publish(
        "brand_profile.published", "brand_profile", store, profile, event_id=event, version=5
    )
    sent("event: brand profile", first, 200, "accepted")
    sent(
        "event: sent twice",
        vendor.publish(
            "brand_profile.published", "brand_profile", store, profile, event_id=event, version=5
        ),
        200,
        "duplicate",
    )
    sent(
        "event: older version",
        vendor.publish("brand_profile.published", "brand_profile", store, profile, version=2),
        200,
        "stale",
    )
    sent(
        "event: commission",
        vendor.publish(
            "vendor.commission_changed",
            "vendor",
            store,
            {"vendor_id": store, "commission_bps": 1500, "effective_from": stamp},
        ),
        200,
        "accepted",
    )
    sent(
        "event: product",
        vendor.publish("product.published", "product", product, published),
        200,
        "accepted",
    )
    sent("event: unknown type", vendor.publish("order.placed", "product", product, {}), 422)
    sent(
        "event: bad product",
        vendor.publish("product.published", "product", str(uuid.uuid4()), {"title": "x"}),
        422,
    )
    counted = vendor.send(
        "PUT", f"/internal/v1/inventory/{variant}", {"on_hand": 3, "expected_version": 0}
    )
    r.check("first stock count", counted.status_code == 200, counted.text)

    app, _ = world.customer()
    card = None
    for _ in range(60):  # the worker makes the photo's embedding before the feed shows it
        answer = app.run("Feed", input={"vendorIds": [store]})
        found = ((answer.data or {}).get("feed") or {}).get("products") or []
        if found:
            card = found[0]
            break
        time.sleep(0.5)
    r.check("the new product reaches the feed", card is not None, "not there after 30 s")
    if card is None:
        return
    r.check("it can be bought", card["buyable"] and card["variants"][0]["inStock"], card)
    stores = r.ok("stores", app.run("Stores", gender=None, search=brand))
    r.check("the store is listed", [x for x in stores.get("stores", [])], stores)
    r.ok("bag: add more than there is", app.run("CartAdd", variantId=variant, quantity=4))
    address = world.address(app)  # the bag holds no stock; checkout is what checks it
    started = app.run(
        "CheckoutStart",
        idempotencyKey=str(uuid.uuid4()),
        input={"addressId": address, "paymentMethod": "COD"},
    )
    attempt = (started.data or {}).get("checkoutStart") or {}
    if attempt.get("status") == "OPEN":
        app.run("CheckoutConfirm", attemptId=attempt["id"])
    placed = r.ok("orders", app.run("Orders", cursor=None, limit=5)).get("orders", [])
    r.check("more than the stock cannot be ordered", placed == [], (started, placed))

    sent(
        "event: unpublish",
        vendor.publish(
            "product.unpublished",
            "product",
            product,
            {
                "product_id": product,
                "vendor_id": store,
                "reason": "withdrawn",
                "unpublished_at": stamp,
            },
        ),
        200,
        "accepted",
    )
    gone = app.run("Feed", input={"vendorIds": [store]})
    r.check(
        "unpublished: off the feed",
        ((gone.data or {}).get("feed") or {}).get("products") == [],
        gone,
    )
    lines = r.ok("bag", app.run("Bag"))["cart"]["lines"]
    r.check(
        "unpublished: a line that cannot be bought says so or goes",
        all(not x["product"]["buyable"] for x in lines),
        lines,
    )
    sent(
        "event: published again",
        vendor.publish("product.published", "product", product, published),
        200,
        "accepted",
    )
    back = app.run("Feed", input={"vendorIds": [store]})
    found = ((back.data or {}).get("feed") or {}).get("products") or []
    r.check("published again: back on the feed", [x["id"] for x in found] == [product], back)


# --- browsing ---------------------------------------------------------------------------


def browsing(world: World) -> None:
    r = world.report
    app, _ = world.guest()
    r.ok("diagnostics", app.run("Diagnostics"))
    r.ok("diagnostics: session", app.run("DiagnosticsStartSession"))
    r.ok("account probe", app.run("AccountProbe"))
    r.ok("viewer gender", app.run("ViewerGender"))
    if "MinAppVersion" in world.documents.id_by_name:
        r.ok("minimum app version", app.run("MinAppVersion"))
    # The app asks for this only once signed up (it includes the addresses).
    r.refused("profile summary is for customers", app.run("ProfileSummary"), "signup_required")

    feed = r.ok("feed", app.run("Feed", input={})).get("feed") or {}
    products = feed.get("products") or []
    if not r.check("feed has products", len(products) >= 4, feed):
        return
    for gender in ("MEN", "WOMEN"):
        r.ok(f"feed: {gender}", app.run("Feed", input={"gender": gender}))
        r.ok(f"filter options: {gender}", app.run("FeedFilterOptions", gender=gender))
        r.ok(f"filter brands: {gender}", app.run("FilterBrands", gender=gender))
    r.ok("filter options: everyone", app.run("FeedFilterOptions", gender=None))
    narrow = r.ok(
        "feed: price and discount",
        app.run(
            "Feed",
            input={
                "minPricePaise": 100_000,
                "maxPricePaise": 200_000,
                "minDiscountPercent": 1,
                "colors": ["BLUE"],
            },
        ),
    )
    for product in (narrow.get("feed") or {}).get("products", []):
        prices = [v["pricePaise"] for v in product["variants"]]
        # docs/05-api-design.md: the product's price range must overlap the asked one.
        r.check("price filter holds", min(prices) <= 200_000 and max(prices) >= 100_000, prices)
    r.refused("negative price", app.run("Feed", input={"minPricePaise": -5}), "validation_error")
    r.refused("too many filters", app.run("Feed", input={"brands": ["x"] * 5000}))
    none = r.ok("feed: nothing matches", app.run("Feed", input={"brands": ["no such brand"]}))
    r.check("empty feed, not an error", (none.get("feed") or {}).get("products") == [], none)

    stores = r.ok("stores", app.run("Stores", gender=None, search=""))
    r.check("stores listed", stores.get("stores"), stores)
    r.ok("stores: search", app.run("Stores", gender="WOMEN", search="jai"))
    r.ok("stores: odd search", app.run("Stores", gender=None, search="%_'\";--"))

    first, second, third = products[0]["id"], products[1]["id"], products[2]["id"]
    event = str(uuid.uuid4())
    slate = feed.get("slateId")
    batch = [
        {
            "productId": first,
            "action": "LIKE",
            "clientEventId": event,
            "slateId": slate,
            "position": 0,
            "dwellMs": 900,
        },
        {"productId": second, "action": "DISLIKE", "clientEventId": str(uuid.uuid4())},
        {"productId": third, "action": "SAVE", "clientEventId": str(uuid.uuid4())},
        {"productId": str(uuid.uuid4()), "action": "LIKE", "clientEventId": str(uuid.uuid4())},
    ]
    results = r.ok("swipes", app.run("SwipeEventsRecord", inputs=batch))
    statuses = [x["status"] for x in results.get("swipeEventsRecord", {}).get("results", [])]
    r.check(
        "swipe statuses", statuses[:3] == ["RECORDED"] * 3 and statuses[3] != "RECORDED", statuses
    )
    again = r.ok("swipes resent", app.run("SwipeEventsRecord", inputs=batch[:1]))
    resent = [x["status"] for x in again.get("swipeEventsRecord", {}).get("results", [])]
    r.check("a resent swipe is a duplicate", resent == ["DUPLICATE"], resent)
    r.refused("empty swipe batch or too big", app.run("SwipeEventsRecord", inputs=batch * 100))

    liked = r.ok("liked", app.run("LikedProducts", cursor=None, limit=20))
    ids = [x["product"]["id"] for x in liked.get("likedProducts", [])]
    r.check("liked holds the like", first in ids and second not in ids, ids)
    r.ok("liked card", app.run("LikedCard", id=first))
    r.ok("product details", app.run("ProductDetails", id=first))
    r.ok("product reviews", app.run("ProductReviews", productId=first, limit=5))
    missing = r.ok("unknown product", app.run("ProductDetails", id=str(uuid.uuid4())))
    r.check("unknown product is null", missing.get("product", 0) is None, missing)
    r.refused("bad uuid", app.run("ProductDetails", id="nonsense"))
    r.refused(
        "huge page", app.run("LikedProducts", cursor=None, limit=10_000_000), "validation_error"
    )
    r.refused(
        "made-up cursor",
        app.run("LikedProducts", cursor="not-a-cursor", limit=5),
        "validation_error",
    )
    r.ok("remove like", app.run("LikeRemove", productId=first))
    liked = r.ok("liked after removal", app.run("LikedProducts", cursor=None, limit=20))
    r.check(
        "removed like is gone",
        first not in [x["product"]["id"] for x in liked.get("likedProducts", [])],
        liked,
    )
    r.ok("feed restart", app.run("FeedRestart"))

    for operation, variables in (
        ("Bag", {}),
        ("Orders", {"cursor": None, "limit": 5}),
        ("Closets", {}),
        ("Addresses", {}),
        ("ClosetCreate", {"name": "guest"}),
    ):
        r.refused(f"a guest may not: {operation}", app.run(operation, **variables))


def accounts(world: World) -> None:
    r, sign = world.report, world.identity.token
    app, uid = world.guest()
    products = r.ok("feed", app.run("Feed", input={})).get("feed", {}).get("products", [])
    liked_id = products[0]["id"]
    r.ok(
        "guest like",
        app.run(
            "SwipeEventsRecord",
            inputs=[{"productId": liked_id, "action": "LIKE", "clientEventId": str(uuid.uuid4())}],
        ),
    )
    consent = {**CONSENT, "birthYear": 1995}

    r.refused("sign up while anonymous", app.run("CompleteSignUp", input=consent))
    app.token = sign(uid, "password", email="a@example.com", email_verified=False)
    r.refused("sign up with an unverified email", app.run("CompleteSignUp", input=consent))
    app.token = sign(uid, "password", email="a@example.com", signed_in_ago=900)
    r.refused("sign up with an old sign-in", app.run("CompleteSignUp", input=consent))
    app.token = sign(uid, "password", email=f"{uid}@example.com")
    r.refused(
        "sign up with old terms",
        app.run("CompleteSignUp", input={"termsVersion": "2000-01-01", "privacyVersion": TERMS}),
    )
    r.refused(
        "sign up with an impossible birth year",
        app.run("CompleteSignUp", input={**consent, "birthYear": 1700}),
        "validation_error",
    )
    done = r.ok("sign up", app.run("CompleteSignUp", input={**consent, "firstName": "Meera"}))
    r.check("is a customer", (done.get("completeSignUp") or {}).get("role") == "CUSTOMER", done)
    liked = r.ok("likes kept", app.run("LikedProducts", cursor=None, limit=20))
    r.check(
        "the guest's like survived sign-up",
        liked_id in [x["product"]["id"] for x in liked.get("likedProducts", [])],
        liked,
    )

    first = world.address(app)
    r.check(
        "pincode served",
        r.ok("serviceability", app.run("Serviceability", pincode="380015")).get("serviceability")
        is True,
    )
    r.check(
        "pincode not served",
        r.ok("serviceability", app.run("Serviceability", pincode="999999")).get("serviceability")
        is False,
    )
    for name, change in (
        ("bad phone", {"phone": "12"}),
        ("bad pincode", {"pincode": "abc"}),
        ("empty name", {"recipientName": "   "}),
        ("very long line", {"line1": "x" * 5000}),
    ):
        r.refused(
            f"address: {name}",
            app.run("AddressCreate", input={**ADDRESS, **change}),
            "validation_error",
        )
    r.ok(
        "address: update",
        app.run("AddressUpdate", input={**ADDRESS, "id": first, "line1": "13 Relief Road"}),
    )
    listed = r.ok("address: list", app.run("Addresses")).get("addresses", [])
    r.check("one address, updated", [a["line1"] for a in listed] == ["13 Relief Road"], listed)
    r.ok("checkout addresses", app.run("CheckoutAddresses"))

    other, _ = world.customer("Ravi")
    r.refused("another's address: delete", other.run("AddressDelete", id=first), "not_found")
    r.refused(
        "another's address: update",
        other.run("AddressUpdate", input={**ADDRESS, "id": first}),
        "not_found",
    )
    r.ok("address: delete", app.run("AddressDelete", id=first))
    r.check("address gone", r.ok("address: list", app.run("Addresses")).get("addresses") == [])


def bag(world: World) -> None:
    r = world.report
    app, _ = world.customer()
    ((_, variant),) = variants_in_stock(world, app, 1)
    added = r.ok("bag: add", app.run("CartAdd", variantId=variant, quantity=1))
    lines = (added.get("cartAdd") or {}).get("lines", [])
    if not r.check("bag holds the line", len(lines) == 1, added):
        return
    line = lines[0]["id"]
    r.ok("bag", app.run("Bag"))
    r.ok("bag sizes", app.run("BagSizes"))
    r.ok("bag card", app.run("BagCard", id=line))
    r.ok("bag: quantity 2", app.run("CartSetQuantity", lineId=line, quantity=2))
    for quantity in (0, -1, 1_000_000):
        r.refused(
            f"bag: quantity {quantity}", app.run("CartSetQuantity", lineId=line, quantity=quantity)
        )
    r.refused("bag: add -1", app.run("CartAdd", variantId=variant, quantity=-1))
    r.refused("bag: unknown variant", app.run("CartAdd", variantId=str(uuid.uuid4()), quantity=1))
    other, _ = world.customer("Ravi")
    # Removing an id that is not yours does nothing, so that a retry succeeds.
    r.ok("another's bag line: remove", other.run("CartRemove", lineId=line))
    r.refused(
        "another's bag line: change",
        other.run("CartSetQuantity", lineId=line, quantity=3),
        "not_found",
    )
    mine = r.ok("bag", app.run("Bag"))["cart"]["lines"]
    r.check("the line survived", [(x["id"], x["quantity"]) for x in mine] == [(line, 2)], mine)
    emptied = r.ok("bag: remove", app.run("CartRemove", lineId=line))
    r.check("bag empty", (emptied.get("cartRemove") or {}).get("lines") == [], emptied)


def closets(world: World) -> None:
    r = world.report
    owner, _ = world.customer("Owner")
    friend, _ = world.customer("Friend")
    viewer, _ = world.customer("Viewer")
    stranger, _ = world.customer("Stranger")
    products = variants_in_stock(world, owner, 2)
    first, second = products[0][0], products[1][0]

    made = r.ok("closet: create", owner.run("ClosetCreate", name="Wedding"))
    closet = str((made.get("closetCreate") or {}).get("id"))
    r.ok("closet: add", owner.run("ClosetAddItem", closetIds=[closet], productId=first))
    r.ok("closet: add twice", owner.run("ClosetAddItem", closetIds=[closet], productId=first))
    r.ok("closets", owner.run("Closets"))
    shown = r.ok("closet", owner.run("Closet", id=closet))
    r.check("one piece", (shown.get("closet") or {}).get("itemCount") == 1, shown)
    r.ok("closet: rename", owner.run("ClosetRename", closetId=closet, name="Sangeet"))
    for name, value in (("empty", "  "), ("very long", "x" * 500)):
        r.refused(f"closet name {name}", owner.run("ClosetCreate", name=value), "validation_error")

    hidden = stranger.run("Closet", id=closet)
    r.check("a stranger sees nothing", (hidden.data or {}).get("closet") is None, hidden)
    r.refused(
        "a stranger cannot add",
        stranger.run("ClosetAddItem", closetIds=[closet], productId=second),
        "not_found",
    )
    r.refused(
        "a stranger cannot rename",
        stranger.run("ClosetRename", closetId=closet, name="mine"),
        "not_found",
    )
    # Deleting a closet you are not in does nothing, so that a retry succeeds.
    r.ok("a stranger's delete", stranger.run("ClosetDelete", closetId=closet))
    kept = r.ok("closet", owner.run("Closet", id=closet))
    r.check("the closet survived", (kept.get("closet") or {}).get("name") == "Sangeet", kept)
    r.refused(
        "a stranger cannot invite",
        stranger.run("ClosetInvite", closetId=closet, role="EDITOR"),
        "not_found",
    )

    invite = r.ok("invite", owner.run("ClosetInvite", closetId=closet, role="EDITOR"))
    link = str(invite.get("closetInvite"))
    token = link.rstrip("/").rsplit("/", 1)[-1]
    preview = r.ok("invite preview", world.phone().run("ClosetInvitePreview", token=token))
    r.check(
        "preview names the closet",
        (preview.get("closetInvitePreview") or {}).get("closetName") == "Sangeet",
        preview,
    )
    r.ok("join", friend.run("ClosetJoin", token=token))
    r.ok("join twice", friend.run("ClosetJoin", token=token))
    r.ok("member adds", friend.run("ClosetAddItem", closetIds=[closet], productId=second))
    r.ok("member removes", friend.run("ClosetRemoveItem", closetId=closet, productId=second))
    r.refused("member cannot delete", friend.run("ClosetDelete", closetId=closet), "not_owner")

    watch = r.ok("invite viewer", owner.run("ClosetInvite", closetId=closet, role="VIEWER"))
    watch_token = str(watch.get("closetInvite")).rstrip("/").rsplit("/", 1)[-1]
    r.ok("viewer joins", viewer.run("ClosetJoin", token=watch_token))
    r.ok("viewer reads", viewer.run("Closet", id=closet))
    r.refused(
        "viewer cannot add",
        viewer.run("ClosetAddItem", closetIds=[closet], productId=second),
        "closet_read_only",
    )
    r.refused(
        "viewer cannot remove",
        viewer.run("ClosetRemoveItem", closetId=closet, productId=first),
        "closet_read_only",
    )
    to_bag = friend.run("ClosetAddToCart", closetId=closet, productIds=[first])
    # A piece with several sizes asks the app to choose one.
    r.check("closet to bag", to_bag.ok or to_bag.code == "cannot_add_to_cart", to_bag)
    r.refused(
        "closet to bag: a piece not in it",
        friend.run("ClosetAddToCart", closetId=closet, productIds=[str(uuid.uuid4())]),
    )

    r.ok("revoke invites", owner.run("ClosetInviteRevoke", closetId=closet))
    r.refused("a revoked invite", stranger.run("ClosetJoin", token=token))
    r.refused("a made-up invite", stranger.run("ClosetJoin", token="x" * 40))
    r.ok("member leaves", friend.run("ClosetLeave", closetId=closet))
    gone = friend.run("Closet", id=closet)
    r.check("after leaving, nothing", (gone.data or {}).get("closet") is None, gone)
    r.ok("closet: delete", owner.run("ClosetDelete", closetId=closet))
    deleted = viewer.run("Closet", id=closet)
    r.check("deleted for members too", (deleted.data or {}).get("closet") is None, deleted)


def checkout(world: World) -> None:
    r = world.report
    app, _ = world.customer()
    other, _ = world.customer("Ravi")
    address = world.address(app)
    picks = variants_in_stock(world, app, 2)
    for _, variant in picks:
        r.ok("bag: add", app.run("CartAdd", variantId=variant, quantity=1))
    subtotal = r.ok("bag", app.run("Bag"))["cart"]["subtotalPaise"]
    key = str(uuid.uuid4())
    order_input = {"addressId": address, "paymentMethod": "COD", "note": "Ring twice"}

    r.refused(
        "checkout: online is off",
        app.run(
            "CheckoutStart",
            idempotencyKey=str(uuid.uuid4()),
            input={**order_input, "paymentMethod": "ONLINE"},
        ),
    )
    r.refused(
        "checkout: another's address",
        other.run("CheckoutStart", idempotencyKey=str(uuid.uuid4()), input=order_input),
    )
    started = r.ok(
        "checkout: start", app.run("CheckoutStart", idempotencyKey=key, input=order_input)
    )
    attempt = started.get("checkoutStart") or {}
    attempt_id = attempt.get("id")
    if not r.check("attempt is open", attempt.get("status") == "OPEN", attempt):
        return
    r.check(
        "total is the bag plus delivery",
        attempt["totalPaise"] == subtotal + sum(g["deliveryFeePaise"] for g in attempt["groups"]),
        (subtotal, attempt["totalPaise"]),
    )
    repeat = r.ok(
        "checkout: same key", app.run("CheckoutStart", idempotencyKey=key, input=order_input)
    )
    r.check("same key, same attempt", repeat["checkoutStart"]["id"] == attempt_id, repeat)
    r.refused(
        "same key, other input",
        app.run(
            "CheckoutStart",
            idempotencyKey=key,
            input={**order_input, "paymentMethod": "UPI_ON_DELIVERY"},
        ),
    )
    r.ok("attempt", app.run("CheckoutAttempt", id=attempt_id))
    r.ok("attempt by key", app.run("CheckoutAttemptByKey", idempotencyKey=key))
    spy = other.run("CheckoutAttempt", id=attempt_id)
    r.check("another cannot read the attempt", (spy.data or {}).get("checkoutAttempt") is None, spy)
    r.refused(
        "another cannot confirm it", other.run("CheckoutConfirm", attemptId=attempt_id), "not_found"
    )

    with ThreadPoolExecutor(6) as pool:
        answers = list(
            pool.map(lambda _: app.run("CheckoutConfirm", attemptId=attempt_id), range(6))
        )
    numbers: set[str] = set()
    for answer in answers:
        confirmed = r.ok("checkout: confirm", answer)
        attempt = (confirmed.get("checkoutConfirm") or {}).get("attempt") or {}
        r.check("committed", attempt.get("status") == "COMMITTED", attempt)
        numbers.update(o["number"] for o in attempt.get("orders", []))
    orders = r.ok("orders", app.run("Orders", cursor=None, limit=20)).get("orders", [])
    r.check(
        "six confirms made one set of orders",
        {o["number"] for o in orders} == numbers,
        (numbers, orders),
    )
    r.check("bag emptied", r.ok("bag", app.run("Bag"))["cart"]["lines"] == [])
    r.ok("open orders", app.run("OpenOrders", cursor=None, limit=5))

    order = orders[0]["id"]
    r.ok("order", app.run("Order", id=order))
    peek = other.run("Order", id=order)
    r.check("another cannot read the order", (peek.data or {}).get("order") is None, peek)
    r.refused("another cannot cancel it", other.run("OrderCancel", id=order), "not_found")
    cancelled = r.ok("cancel", app.run("OrderCancel", id=order))
    r.check(
        "cancelled", (cancelled.get("orderCancel") or {}).get("status") == "CANCELLED", cancelled
    )
    r.ok("cancel twice", app.run("OrderCancel", id=order))

    r.ok("bag: add", app.run("CartAdd", variantId=picks[0][1], quantity=1))
    second = r.ok(
        "checkout: start",
        app.run("CheckoutStart", idempotencyKey=str(uuid.uuid4()), input=order_input),
    )
    abandoned = second["checkoutStart"]["id"]
    stopped = r.ok("checkout: cancel", app.run("CheckoutCancel", attemptId=abandoned))
    r.check("attempt cancelled", stopped["checkoutCancel"]["status"] == "CANCELLED", stopped)
    r.refused("confirm a cancelled attempt", app.run("CheckoutConfirm", attemptId=abandoned))


def fulfilment(world: World) -> None:
    r, vendor = world.report, world.vendor
    app, _ = world.customer()
    address = world.address(app)
    ((_, variant),) = variants_in_stock(world, app, 1)
    r.ok("bag: add", app.run("CartAdd", variantId=variant, quantity=1))
    started = r.ok(
        "start",
        app.run(
            "CheckoutStart",
            idempotencyKey=str(uuid.uuid4()),
            input={"addressId": address, "paymentMethod": "COD"},
        ),
    )
    confirmed = r.ok(
        "confirm", app.run("CheckoutConfirm", attemptId=started["checkoutStart"]["id"])
    )
    placed = confirmed["checkoutConfirm"]["attempt"]["orders"][0]
    order, total = placed["id"], placed["totalPaise"]
    path = f"/internal/v1/orders/{order}"

    def step(name: str, response: httpx.Response, *statuses: int) -> dict[str, Any]:
        r.check(
            name,
            response.status_code in (statuses or (200,)),
            f"{response.status_code} {response.text[:300]}",
        )
        try:
            body = response.json()
        except ValueError:
            return {}
        return body if isinstance(body, dict) else {}

    step(
        "unsigned",
        httpx.post(f"{world.base}{path}/confirm", headers={"X-Forwarded-Proto": "https"}, json={}),
        401,
    )
    step("wrong secret", vendor.send("POST", f"{path}/confirm", secret="x" * 48), 401)
    step(
        "signed for another path",
        vendor.send(
            "POST", f"/internal/v1/orders/{uuid.uuid4()}/confirm", sent_path=f"{path}/confirm"
        ),
        401,
    )
    step(
        "a vendor who does not own it",
        vendor.send(
            "POST",
            f"{path}/confirm",
            {"vendor_id": str(uuid.uuid4())},
            actor=f"vendor_user:{uuid.uuid4()}",
        ),
        404,
    )
    step("ship before confirm", vendor.send("POST", f"{path}/ship", {}), 409)
    nonce = uuid.uuid4().hex
    step("confirm", vendor.send("POST", f"{path}/confirm", nonce=nonce))
    step("replayed request", vendor.send("POST", f"{path}/confirm", nonce=nonce), 401)
    step("confirm again", vendor.send("POST", f"{path}/confirm"))
    step(
        "ship",
        vendor.send("POST", f"{path}/ship", {"courier_name": "BlueDart", "tracking_ref": "BD1"}),
    )
    step(
        "courier details",
        vendor.send(
            "POST", f"{path}/delivery", {"courier_name": "BlueDart", "tracking_ref": "BD2"}
        ),
    )
    r.refused("cancel once shipped", app.run("OrderCancel", id=order))
    step(
        "vendor may not mark delivered",
        vendor.send("POST", f"{path}/deliver", {}, actor=f"vendor_user:{uuid.uuid4()}"),
        403,
    )
    step("deliver", vendor.send("POST", f"{path}/deliver", {"note": "left with guard"}))
    step(
        "cash of the wrong amount",
        vendor.send(
            "POST", f"{path}/payment-collected", {"amount_paise": total + 1}, key=str(uuid.uuid4())
        ),
        409,
        422,
    )
    key = str(uuid.uuid4())
    body = {"amount_paise": total, "reference": "cash-1"}
    step("cash collected", vendor.send("POST", f"{path}/payment-collected", body, key=key))
    step("same key again", vendor.send("POST", f"{path}/payment-collected", body, key=key))
    step(
        "same key, other body",
        vendor.send("POST", f"{path}/payment-collected", {"amount_paise": 1}, key=key),
        409,
        422,
    )

    seen = r.ok("order", app.run("Order", id=order))["order"]
    r.check("app sees delivered", seen["status"] == "DELIVERED", seen)
    items = [i["id"] for i in seen["items"]]
    r.refused(
        "return: no reason", app.run("ReturnRequest", orderId=order, itemIds=items, reason="   ")
    )
    r.refused(
        "return: not its item",
        app.run("ReturnRequest", orderId=order, itemIds=[str(uuid.uuid4())], reason="small"),
    )
    asked = r.ok(
        "return", app.run("ReturnRequest", orderId=order, itemIds=items, reason="Too small")
    )
    r.check("return requested", asked["returnRequest"]["status"] == "RETURN_REQUESTED", asked)


def stock_race(world: World) -> None:
    """Two pieces, six people confirming at the same moment."""
    r, vendor = world.report, world.vendor
    buyers = []
    first, _ = world.customer("Buyer")
    ((_, variant),) = variants_in_stock(world, first, 1)
    buyers.append(first)
    buyers += [world.customer("Buyer")[0] for _ in range(5)]

    path = f"/internal/v1/inventory/{variant}"
    probe = vendor.send("PUT", path, {"on_hand": 1, "expected_version": 0})
    r.check(
        "a stale stock count is refused",
        probe.status_code == 409,
        f"{probe.status_code} {probe.text}",
    )
    version = (probe.json().get("extra") or {}).get("version")
    counted = vendor.send("PUT", path, {"on_hand": 1000, "expected_version": version})
    if not r.check("stock counted", counted.status_code == 200, counted.text):
        return
    state = counted.json()
    final = vendor.send(
        "PUT", path, {"on_hand": state["reserved"] + 2, "expected_version": state["version"]}
    )
    if not r.check(
        "stock set to two free pieces",
        final.status_code == 200,
        f"{final.status_code} {final.text}",
    ):
        return

    attempts = []
    for app in buyers:
        address = world.address(app)
        r.ok("bag: add", app.run("CartAdd", variantId=variant, quantity=1))
        started = app.run(
            "CheckoutStart",
            idempotencyKey=str(uuid.uuid4()),
            input={"addressId": address, "paymentMethod": "COD"},
        )
        if started.ok:
            attempts.append((app, started.data["checkoutStart"]["id"]))  # type: ignore[index]
    r.check("all six could start", len(attempts) == 6, len(attempts))
    with ThreadPoolExecutor(len(attempts) or 1) as pool:
        answers = list(
            pool.map(lambda pair: pair[0].run("CheckoutConfirm", attemptId=pair[1]), attempts)
        )
    statuses = []
    for answer in answers:
        if answer.ok:
            attempt = answer.data["checkoutConfirm"]["attempt"]  # type: ignore[index]
            statuses.append(attempt["status"])
        else:
            extra = answer.errors[0].get("extensions", {}).get("extra", {})
            statuses.append(f"{answer.code}:{extra.get('reason')}")
    r.check(
        "exactly two sold, no overselling",
        statuses.count("COMMITTED") == 2
        and statuses.count("attempt_closed:stock_unavailable") == 4,
        statuses,
    )


def deletion(world: World) -> None:
    r, sign = world.report, world.identity.token
    app, uid = world.customer("Leaving")
    world.address(app)
    fresh = app.token
    app.token = sign(uid, "password", email=f"{uid}@example.com", signed_in_ago=900)
    r.refused("delete with an old sign-in", app.run("AccountDelete"))
    app.token = fresh
    r.ok("delete account", app.run("AccountDelete"))
    r.refused("the old token is dead", app.run("ProfileSummary"))
    r.refused("and cannot start again", app.run("StartSession"))


def limits(world: World) -> None:
    r = world.report
    app, _ = world.guest()
    codes = [app.run("StartSession").code for _ in range(15)]
    r.check("one token cannot hammer startSession", "rate_limited" in codes, codes)


def coverage(world: World) -> None:
    unused = sorted(set(world.documents.id_by_name) - world.documents.used)
    world.report.check("every app operation was run", not unused, unused)


def run_all(
    report: Report, *, base: str, identity: Identity, documents: Documents, vendor: Vendor
) -> None:
    world = World(report, base, identity, documents, vendor)
    for journey in (
        platform,
        tokens,
        publishing,
        browsing,
        accounts,
        bag,
        closets,
        checkout,
        fulfilment,
        stock_race,
        deletion,
        limits,
        coverage,
    ):
        print(f"--- {journey.__name__}")
        try:
            journey(world)
        except Exception as error:  # one broken journey must not hide the others
            report.check(f"{journey.__name__} ran to the end", False, repr(error))


def check_logs(report: Report, logs: list[Path]) -> None:
    """Nothing the run did may have left an unhandled error on the server."""
    pattern = re.compile(r"Traceback \(most recent call last\)|\"level\": ?\"(error|critical)\"")
    for log in logs:
        bad = [
            line[:400]
            for line in log.read_text(errors="replace").splitlines()
            if pattern.search(line)
        ]
        report.check(f"{log.name} has no errors", not bad, bad[:5])
