"""Four 500s reproduced on the live code: each had a normal or hostile client behind it."""

import uuid
from unittest import mock

from django.contrib.auth.hashers import make_password
from django.test import TestCase
from google.auth import exceptions as google_exceptions

from api.models.brand_model import Brand
from api.models.items_model import Item
from api.models.order_model import Order
from api.models.user_model import User
from api.tests.auth_helpers import make_guest, post_json


class DateOfBirthTests(TestCase):
    def signup(self, date_of_birth, phone="8100000001"):
        guest = make_guest()
        resp = post_json(self.client, "/v1/auth/signup", {
            "user_id": str(guest.user_id), "name": "N", "phone_number": phone,
            "password": "pass-12345", "gender": "men", "date_of_birth": date_of_birth,
        })
        guest.refresh_from_db()
        return resp, guest

    def test_a_date_of_birth_is_stored(self):
        resp, guest = self.signup("2000-01-31")

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(guest.date_of_birth.isoformat(), "2000-01-31")

    def test_a_badly_formed_date_of_birth_is_refused(self):
        for value in ("31/01/2000", "2000-02-30", "tomorrow", 20000131, ["2000-01-31"], {"y": 2000}, True):
            with self.subTest(value=value):
                resp, guest = self.signup(value)

                self.assertEqual(resp.status_code, 400)
                self.assertIn("error", resp.json())
                self.assertIsNone(guest.phone_number)


class OrderListTests(TestCase):
    def test_a_user_with_an_order_gets_the_list(self):
        user_id = uuid.uuid4()
        item = Item.objects.create(title="Blue shirt", store="Zara", price="100", image_url="https://static.zara.net/a.jpg")
        order = Order.objects.create(
            user_id=user_id, user_name="N", total_amount=100, address_line="a", city="c", state="s", pincode="1"
        )
        order.items.add(item)

        resp = self.client.get(f"/v1/order/user/{user_id}")

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()[0]["items"], ["Blue shirt"])
        self.assertEqual(resp.json()[0]["order_id"], str(order.order_id))


class SellerLoginTests(TestCase):
    def test_the_correct_password_logs_in(self):
        brand = Brand.objects.create(
            poc_name="P", email="seller@example.com", phone="9", password=make_password("pass-12345"), brand_name="B"
        )

        resp = post_json(self.client, "/v1/seller-login/", {"email": "seller@example.com", "password": "pass-12345"})

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["brand_id"], str(brand.brand_id))


class GoogleTokenTests(TestCase):
    def login(self, body=None):
        return post_json(self.client, "/v1/auth/google-login", body or {"id_token": "a-token"})

    def test_wrong_issuer_is_refused(self):
        claims = {"iss": "https://evil.example", "sub": "1", "email": "a@example.com"}
        # Only the signature check is replaced, so google-auth's own issuer check runs.
        with mock.patch("google.oauth2.id_token.verify_token", return_value=claims):
            resp = self.login()

        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.json(), {"error": "Invalid Google token"})
        self.assertFalse(User.objects.filter(google_id="1").exists())

    def test_google_being_unreachable_is_not_blamed_on_the_token(self):
        error = google_exceptions.TransportError("connection refused to 10.0.0.7")
        with mock.patch("google.oauth2.id_token.verify_token", side_effect=error):
            resp = self.login()

        self.assertEqual(resp.status_code, 503)
        self.assertNotIn("10.0.0.7", resp.content.decode())

    def test_a_token_without_the_claims_we_need_is_refused(self):
        for claims in ({"sub": "1"}, {"email": "a@example.com"}):
            claims["iss"] = "accounts.google.com"
            with self.subTest(claims=claims), mock.patch("google.oauth2.id_token.verify_token", return_value=claims):
                self.assertEqual(self.login().status_code, 400)

    def test_a_token_that_is_not_a_string_is_refused(self):
        for token in (123, ["a.b.c"], {"a": 1}, True):
            with self.subTest(token=token):
                self.assertEqual(self.login({"id_token": token}).status_code, 400)

    def test_an_account_without_a_name_can_sign_in(self):
        claims = {"iss": "accounts.google.com", "sub": "no-name", "email": "nn@example.com"}
        with mock.patch("google.oauth2.id_token.verify_token", return_value=claims):
            resp = self.login()

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["user"]["name"], "nn")

    def test_a_duplicated_google_account_can_still_sign_in(self):
        # Two first sign-ins racing each other used to create two rows, after which every
        # later sign-in failed with MultipleObjectsReturned.
        for _ in range(2):
            User.objects.create(name="N", email="d@example.com", google_id="dup", password="")
        claims = {"iss": "accounts.google.com", "sub": "dup", "email": "d@example.com", "name": "N"}
        with mock.patch("google.oauth2.id_token.verify_token", return_value=claims):
            first, second = self.login(), self.login()

        self.assertEqual(first.status_code, 200)
        self.assertEqual(first.json()["user"]["user_id"], second.json()["user"]["user_id"])
