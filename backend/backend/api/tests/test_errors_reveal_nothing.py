"""An unexpected failure is answered with a fixed text and logged. The exception's own text used to
go out: SQL, host names, model names and file paths, to anyone who could cause the error."""

import json
from unittest import mock

from django.db import OperationalError

from api.tests.helpers import ApiTestCase, make_account, make_item
from api.utils.errors import UNEXPECTED

SECRET = 'connection to server at "db.internal" (10.0.0.7), user "shazlo" failed'
NOBODY = "00000000-0000-0000-0000-000000000000"
LOGGER = "api.utils.errors"
# add-collab's errors also carry what keeps installed apps from listing them (test_closet_members.py).
EXTRA = {"/v1/closets/add-collab": {"already_member": "True"}}


class UnexpectedErrorTests(ApiTestCase):
    def assert_hidden(self, resp, status, message=UNEXPECTED, extra=()):
        self.assertEqual(resp.status_code, status)
        self.assertEqual(json.loads(resp.content), {"error": message, **dict(extra)})

    def check(self, target, status, call, error=OperationalError, extra=()):
        """`target` breaks while the route runs: the answer is the fixed text, the log has it all."""
        with mock.patch(target, side_effect=error(SECRET)), self.assertLogs(LOGGER, "ERROR") as logs:
            resp = call()
        self.assert_hidden(resp, status, extra=extra)
        self.assertIn(SECRET, "\n".join(logs.output))

    def test_creating_a_payment(self):
        self.check("api.views.razorpay_views.client.order.create", 400,
                   lambda: self.post("/v1/order", {"amount": 100}), RuntimeError)

    def test_closet_create(self):
        user = make_account()
        self.check("api.views.closets_views.Closet.objects.create", 400,
                   lambda: self.post("/v1/closets/create/", {"user_id": str(user.user_id), "name": "a"}))

    def test_closet_list(self):
        user = make_account()
        self.check("api.views.closets_views.Closet.objects.filter", 400,
                   lambda: self.client.get(f"/v1/closets/{user.user_id}/"))

    def test_other_closet_routes(self):
        user, item = make_account(), make_item()
        ids = {"user_id": str(user.user_id), "closet_id": NOBODY}
        for path, body in (
            ("/v1/closets/add-item/", {"closet_ids": [NOBODY], "item_id": str(item.item_id)}),
            ("/v1/closets/add-collab", ids),
            ("/v1/closets/delete", ids),
        ):
            with self.subTest(path):
                self.check("api.views.closets_views.get_object_or_404", 400,
                           lambda path=path, body=body: self.post(path, body), extra=EXTRA.get(path, ()))

    def test_feed(self):
        self.check("api.views.recommendation_views.get_all_items_cached", 500,
                   lambda: self.post("/v1/items/getinitial", {}))

    def test_similar_items(self):
        self.check("api.views.recommendation_views.get_object_or_404", 500,
                   lambda: self.post("/v1/items/discover_similar", {"user_id": NOBODY, "closet_id": NOBODY}))

    def test_recalculating_the_vector(self):
        user = make_account()
        self.check("api.views.recommendation_views.User.objects.get", 500,
                   lambda: self.post("/v1/user/calculatevector", {"user_id": str(user.user_id)}))


class ExpectedErrorTests(ApiTestCase):
    """The caller's own mistakes keep their status, say something useful and are not logged as
    failures. The old text named our models ("No Closet matches the given query.")."""

    def test_a_closet_or_person_that_does_not_exist(self):
        user = make_account()
        for path, body in (
            ("/v1/closets/create/", {"user_id": NOBODY, "name": "a"}),
            ("/v1/closets/add-item/", {"closet_ids": [NOBODY], "item_id": NOBODY}),
            ("/v1/closets/add-collab", {"closet_id": NOBODY, "user_id": str(user.user_id)}),
            ("/v1/closets/delete", {"closet_id": NOBODY, "user_id": str(user.user_id)}),
        ):
            with self.subTest(path), self.assertNoLogs(LOGGER, "ERROR"):
                resp = self.post(path, body)
                self.assertEqual((resp.status_code, resp.json()), (400, {"error": "Not found", **EXTRA.get(path, {})}))

    def test_an_id_that_is_not_an_id(self):
        for path, body in (
            ("/v1/closets/create/", {"user_id": "x", "name": "a"}),
            ("/v1/closets/add-collab", {"closet_id": "x", "user_id": "y"}),
        ):
            with self.subTest(path), self.assertNoLogs(LOGGER, "ERROR"):
                resp = self.post(path, body)
                self.assertEqual(resp.status_code, 400)
                self.assertEqual(resp.json(), {"error": "Invalid value in the request.", **EXTRA.get(path, {})})
        self.assertEqual(self.client.get("/v1/closets/x/").status_code, 400)

    def test_a_name_that_is_too_long(self):
        user = make_account()
        resp = self.post("/v1/closets/create/", {"user_id": str(user.user_id), "name": "x" * 5000})
        self.assertEqual((resp.status_code, resp.json()), (400, {"error": "Invalid value in the request."}))

    def test_a_malformed_body_still_says_what_is_wrong(self):
        resp = self.client.post("/v1/closets/create/", data="{", content_type="application/json")
        self.assertEqual(resp.status_code, 400)
        self.assertIn("JSON parse error", resp.json()["error"])
        resp = self.post("/v1/closets/create/", {"user_id": NOBODY, "name": "a\x00"})
        self.assertEqual(resp.json(), {"error": "Text contains characters that cannot be stored."})


class PaymentSignatureTests(ApiTestCase):
    PATH = "/v1/verify-payment/"
    IDS = {"razorpay_order_id": "order_1", "razorpay_payment_id": "pay_1"}

    def test_a_signature_that_is_missing_or_is_not_text_is_invalid(self):
        for signature in (None, "", "wrong", "é", 5, ["a"], {"a": 1}, True):
            with self.subTest(signature=signature), self.assertNoLogs(LOGGER, "ERROR"):
                resp = self.post(self.PATH, {**self.IDS, "razorpay_signature": signature})
                self.assertEqual(resp.status_code, 400)
                self.assertEqual(resp.json(), {"status": "failed", "reason": "Invalid signature"})
        self.assertEqual(self.post(self.PATH, {}).status_code, 400)

    def test_the_right_signature_is_accepted(self):
        import hashlib
        import hmac

        from api.views.razorpay_views import RAZORPAY_KEY_SECRET

        good = hmac.new(RAZORPAY_KEY_SECRET.encode(), b"order_1|pay_1", hashlib.sha256).hexdigest()
        resp = self.post(self.PATH, {**self.IDS, "razorpay_signature": good})
        self.assertEqual((resp.status_code, resp.json()), (200, {"status": "success"}))
