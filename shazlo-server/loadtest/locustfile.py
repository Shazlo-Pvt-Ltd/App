"""How a shopper uses the app, for Locust. Start it with shop_load.py, which prepares everything.

It runs in Locust's own environment, without Django: what it needs (tokens, document ids, what is
for sale) is in the JSON file named by SHOP_SETUP. The queries, the batch of five swipes and the
order of the calls are the app's (app-expo/src/features/feed, bag and checkout).
"""

import itertools
import json
import os
import random
import uuid
from typing import Any

from locust import between, constant, task
from locust.contrib.fasthttp import FastHttpUser

with open(os.environ["SHOP_SETUP"], encoding="utf-8") as setup_file:
    SETUP = json.load(setup_file)
SWIPES_IN_A_BATCH = 5
people = itertools.count()
# Answers that say "no" on purpose. Anything else in `errors` is a failure.
SOLD_OUT = {"insufficient_stock", "attempt_closed"}


class Person(FastHttpUser):
    abstract = True

    def on_start(self) -> None:
        # Locust starts one process per CPU, and each counts on its own.
        index = next(people) * SETUP["processes"] + self.process()
        self.me = SETUP["people"][index % len(SETUP["people"])]
        self.call("StartSession")

    def process(self) -> int:
        """Which of Locust's processes this is, from 0; the only one is 0 too."""
        return max(getattr(self.environment.runner, "worker_index", 0), 0)

    def call(
        self, operation: str, refusals: frozenset[str] | set[str] = frozenset(), **variables: Any
    ) -> Any:
        """Send one of the app's operations. Returns its data, or None if it was refused."""
        body = {
            "variables": variables,
            "extensions": {
                "persistedQuery": {"version": 1, "sha256Hash": SETUP["documents"][operation]}
            },
        }
        headers = {"Authorization": f"Bearer {self.me['token']}"}
        with self.client.post(
            "/graphql", json=body, headers=headers, name=operation, catch_response=True
        ) as response:
            try:
                answer = response.json() or {}
            except ValueError:
                answer = {}
            errors = answer.get("errors") or []
            codes = {(e.get("extensions") or {}).get("code") or e["message"] for e in errors}
            if response.status_code != 200 or (errors and not codes <= refusals):
                response.failure(f"{response.status_code} {sorted(map(str, codes))}")
                return None
            response.success()
            return None if errors else answer["data"]

    def buy(self, variant: str) -> None:
        if self.call("CartAdd", SOLD_OUT, variantId=variant, quantity=1) is None:
            return
        self.call("Bag")
        self.call("CheckoutOptions")
        self.call("CheckoutAddresses")
        started = self.call(
            "CheckoutStart",
            SOLD_OUT,
            idempotencyKey=str(uuid.uuid4()),
            input={"addressId": self.me["address"], "paymentMethod": "COD"},
        )
        if started is not None:
            attempt = started["checkoutStart"]["id"]
            self.call("CheckoutConfirm", SOLD_OUT, attemptId=attempt)


class Shopper(Person):
    """Swipes a card about every second and a half, opens one in five, buys one in forty."""

    wait_time = between(1, 2)

    def on_start(self) -> None:
        super().on_start()
        self.cards: list[Any] = []
        self.swipes: list[Any] = []
        self.just_arrived = True
        self.taste = random.choice(SETUP["categories"])  # noqa: S311

    @task
    def swipe(self) -> None:
        if not self.cards:
            data = self.call("Feed", input={})
            if data is None:
                return
            self.slate = data["feed"]["slateId"]
            self.cards = list(enumerate(data["feed"]["products"]))
            if not self.cards:  # seen everything: the app offers to start again
                self.call("FeedRestart")
                return
            if self.just_arrived:  # or everyone would ask for new cards at the same moment
                self.just_arrived = False
                self.cards = self.cards[random.randrange(len(self.cards)) :]  # noqa: S311
        position, product = self.cards.pop(0)
        if random.random() < 0.2:  # noqa: S311
            self.call("ProductDetails", id=product["id"])
        liked = self.taste in product["title"] or random.random() < 0.1  # noqa: S311
        self.swipes.append(
            {
                "productId": product["id"],
                "action": "LIKE" if liked else "DISLIKE",
                "clientEventId": str(uuid.uuid4()),
                "slateId": self.slate,
                "position": position,
                "dwellMs": 1500,
            }
        )
        if len(self.swipes) >= SWIPES_IN_A_BATCH:
            self.call("SwipeEventsRecord", inputs=self.swipes)
            self.swipes = []
        if random.random() < 0.025:  # noqa: S311
            self.buy(random.choice(product["variants"])["id"])  # noqa: S311


class LastOnes(Person):
    """Everyone wants the same product, of which there are too few, at the same moment."""

    wait_time = constant(3600)  # each person tries once

    @task
    def buy_it(self) -> None:
        self.buy(SETUP["last_ones"])
