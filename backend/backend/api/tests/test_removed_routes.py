"""B1, D2, D3, D4: admin-only jobs and catalogue/order dumps are no longer public routes."""

import uuid

from django.test import TestCase
from django.urls import Resolver404, resolve

REMOVED = [
    ("get", "/v1/order/all"),  # B1: every order with name and address
    ("post", "/v1/items/find_dups"),  # D2: deletes products, rewrites carts
    ("post", "/v1/items/create"),  # D3: bulk import, spends Cloudinary/embedding quota
    ("get", "/v1/items/getall"),  # D4: whole catalogue with embeddings
]

# Routes the app calls that sit next to the removed ones; they must stay.
STILL_ROUTED = [
    "/v1/items/getimage",
    "/v1/items/getinitial",
    "/v1/items/discover_similar",
    "/v1/order-db/",
    f"/v1/order/user/{uuid.uuid4()}",
]


class RemovedRoutesTests(TestCase):
    def test_admin_only_routes_are_gone(self):
        for method, path in REMOVED:
            with self.subTest(path=path):
                # Checked first so the old code's views are never run by this test.
                with self.assertRaises(Resolver404):
                    resolve(path)
                self.assertEqual(getattr(self.client, method)(path).status_code, 404)

    def test_neighbouring_app_routes_still_resolve(self):
        for path in STILL_ROUTED:
            with self.subTest(path=path):
                resolve(path)
