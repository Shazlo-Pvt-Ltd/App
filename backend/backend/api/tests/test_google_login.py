"""A2: /v1/auth/google-login may merge a new Google account only into a guest."""

import uuid
from unittest import mock

from django.test import TestCase

from api.models.user_model import User
from api.tests.auth_helpers import make_guest, make_registered, post_json

GOOGLE_LOGIN = "/v1/auth/google-login"


def google_identity(sub=None):
    sub = sub or "google-sub-" + uuid.uuid4().hex[:12]
    return {"email": f"{sub}@gmail.com", "name": "Google Person", "sub": sub}


def google_login(client, identity, user_id=None):
    body = {"id_token": "a-valid-google-token"}
    if user_id is not None:
        body["user_id"] = str(user_id)
    with mock.patch("google.oauth2.id_token.verify_oauth2_token", return_value=identity):
        return post_json(client, GOOGLE_LOGIN, body)


class GoogleLoginDoesNotMergeIntoRegisteredAccountsTests(TestCase):
    def test_registered_account_is_not_taken_over(self):
        cases = {
            "app sign-up (email and phone)": {},
            "phone only": {"phone_number": "9555555555"},
            "email only": {"email": "victim@example.com"},
            "another Google account": {"google_id": "google-sub-victim"},
        }
        for label, fields in cases.items():
            with self.subTest(label):
                victim = make_registered(**fields)
                before = (victim.name, victim.email, victim.phone_number, victim.google_id, victim.is_shadow)
                identity = google_identity()

                resp = google_login(self.client, identity, user_id=victim.user_id)

                self.assertEqual(resp.status_code, 200)
                new_id = resp.json()["user"]["user_id"]
                self.assertNotEqual(new_id, str(victim.user_id))
                victim.refresh_from_db()
                self.assertEqual(
                    (victim.name, victim.email, victim.phone_number, victim.google_id, victim.is_shadow), before
                )
                created = User.objects.get(google_id=identity["sub"])
                self.assertEqual(str(created.user_id), new_id)
                self.assertEqual(created.email, identity["email"])

    def test_signing_in_again_reaches_the_new_account_not_the_victim(self):
        victim = make_registered()
        identity = google_identity()
        first = google_login(self.client, identity, user_id=victim.user_id)

        again = google_login(self.client, identity, user_id=victim.user_id)

        self.assertEqual(again.json()["user"]["user_id"], first.json()["user"]["user_id"])
        self.assertNotEqual(again.json()["user"]["user_id"], str(victim.user_id))


class GoogleLoginUnchangedPathsTests(TestCase):
    def test_guest_is_merged(self):
        guest = make_guest()
        identity = google_identity()

        resp = google_login(self.client, identity, user_id=guest.user_id)

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["user"]["user_id"], str(guest.user_id))
        self.assertFalse(resp.json()["onboarded"])
        guest.refresh_from_db()
        self.assertEqual(guest.google_id, identity["sub"])
        self.assertEqual(guest.email, identity["email"])
        self.assertEqual(guest.name, identity["name"])
        self.assertFalse(guest.is_shadow)

    def test_existing_google_user_logs_in(self):
        identity = google_identity()
        existing = make_registered(google_id=identity["sub"], email=identity["email"])
        guest = make_guest()

        resp = google_login(self.client, identity, user_id=guest.user_id)

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["user"]["user_id"], str(existing.user_id))
        # Only the existing account holds this Google id. (#88 may also move the guest's data
        # into it and delete the guest row, so the guest itself is not checked here.)
        self.assertEqual(list(User.objects.filter(google_id=identity["sub"])), [existing])

    def test_new_user_without_or_with_unknown_user_id(self):
        for user_id in (None, uuid.uuid4()):
            with self.subTest(user_id=user_id):
                identity = google_identity()
                resp = google_login(self.client, identity, user_id=user_id)
                self.assertEqual(resp.status_code, 200)
                self.assertEqual(
                    resp.json()["user"]["user_id"], str(User.objects.get(google_id=identity["sub"]).user_id)
                )

    def test_invalid_google_token_is_still_400(self):
        with mock.patch("google.oauth2.id_token.verify_oauth2_token", side_effect=ValueError("bad token")):
            resp = post_json(self.client, GOOGLE_LOGIN, {"id_token": "forged", "user_id": str(make_guest().user_id)})
        self.assertEqual(resp.status_code, 400)
