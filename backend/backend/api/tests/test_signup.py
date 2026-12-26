"""A1: /v1/auth/signup may only upgrade a guest, never overwrite a registered account."""

import uuid

from django.contrib.auth.hashers import check_password, is_password_usable
from django.test import TestCase

from api.models.user_model import User
from api.tests.auth_helpers import make_guest, make_registered, post_json
from api.tests.helpers import make_item

SIGNUP = "/v1/auth/signup"


def signup_body(user_id, phone="8000000001", password="attacker-pass-456"):
    # The fields GetStarted.jsx / AuthScreenProfile.jsx send (AuthScreenProfile puts the
    # email in phone_number).
    return {
        "user_id": str(user_id),
        "name": "Someone Else",
        "email": "someone@example.com",
        "phone_number": phone,
        "password": password,
        "gender": "women",
    }


class SignupRefusesRegisteredAccountsTests(TestCase):
    def test_registered_account_is_not_overwritten(self):
        owner = make_registered(password="owner-pass-123")
        before = (owner.name, owner.email, owner.phone_number, owner.password)

        resp = post_json(self.client, SIGNUP, signup_body(owner.user_id))

        self.assertEqual(resp.status_code, 409)
        self.assertIn("error", resp.json())
        owner.refresh_from_db()
        self.assertEqual((owner.name, owner.email, owner.phone_number, owner.password), before)
        self.assertFalse(check_password("attacker-pass-456", owner.password))

        # The owner can still log in; the caller's credentials do not exist.
        ok = post_json(self.client, "/v1/auth/login", {"identifier": before[2], "password": "owner-pass-123"})
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(ok.json()["user"]["user_id"], str(owner.user_id))
        nope = post_json(self.client, "/v1/auth/login", {"identifier": "8000000001", "password": "attacker-pass-456"})
        self.assertEqual(nope.status_code, 404)

    def test_any_sign_in_method_counts_as_registered(self):
        cases = {
            "email only": {"email": "owner@example.com"},
            "phone only": {"phone_number": "9222222222"},
            "google only": {"google_id": "google-sub-owner"},
        }
        for label, fields in cases.items():
            with self.subTest(label):
                owner = make_registered(**fields)
                resp = post_json(self.client, SIGNUP, signup_body(owner.user_id, phone="8" + str(uuid.uuid4().int)[:9]))
                self.assertEqual(resp.status_code, 409)
                owner.refresh_from_db()
                self.assertEqual(owner.name, "Owner")
                for field, value in fields.items():
                    self.assertEqual(getattr(owner, field), value)

    def test_a_guest_cannot_be_signed_up_twice(self):
        guest = make_guest()
        first = post_json(self.client, SIGNUP, signup_body(guest.user_id, phone="8111111111", password="first-pass-1"))
        self.assertEqual(first.status_code, 200)

        second = post_json(self.client, SIGNUP, signup_body(guest.user_id, phone="8333333333", password="second-pass-2"))

        self.assertEqual(second.status_code, 409)
        guest.refresh_from_db()
        self.assertEqual(guest.phone_number, "8111111111")
        self.assertTrue(check_password("first-pass-1", guest.password))


class SignupStillUpgradesGuestsTests(TestCase):
    """What the app relies on, unchanged."""

    def test_guest_signup_succeeds_and_can_log_in(self):
        guest = make_guest()

        resp = post_json(self.client, SIGNUP, signup_body(guest.user_id, phone="8444444444", password="guest-pass-1"))

        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["user"]["user_id"], str(guest.user_id))
        self.assertEqual(body["user"]["phone_number"], "8444444444")
        guest.refresh_from_db()
        self.assertEqual(guest.name, "Someone Else")
        self.assertTrue(check_password("guest-pass-1", guest.password))
        login = post_json(self.client, "/v1/auth/login", {"identifier": "8444444444", "password": "guest-pass-1"})
        self.assertEqual(login.status_code, 200)

    def test_missing_and_unknown_user_id_are_unchanged(self):
        self.assertEqual(post_json(self.client, SIGNUP, {"name": "x"}).status_code, 400)
        self.assertEqual(post_json(self.client, SIGNUP, signup_body(uuid.uuid4())).status_code, 404)
        self.assertFalse(User.objects.filter(phone_number="8000000001").exists())


class NewGuestTests(TestCase):
    def test_a_new_guest_has_no_password(self):
        """No password at all, so none is hashed for it, which cost a quarter of a second of CPU
        for anyone who asked."""
        make_item()

        resp = post_json(self.client, "/v1/auth/shadow", {})

        self.assertEqual(resp.status_code, 201)
        guest = User.objects.get(user_id=resp.json()["user"]["user_id"])
        self.assertFalse(is_password_usable(guest.password))
