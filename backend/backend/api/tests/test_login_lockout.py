"""Nobody can stop another person signing in by taking their phone number as an email address.

Sign-up stored whatever ``email`` the caller sent, and login tried only the first account that
matched the identifier, email first.
"""

import uuid
from datetime import timedelta

from django.utils import timezone

from api.models.user_model import User
from api.tests.auth_helpers import make_guest, make_registered
from api.tests.helpers import ApiTestCase

VICTIM = "9812345678"
# Sorts before every random user_id, so a query that does not say its order finds this one first.
FIRST_ID = uuid.UUID(int=1)


class SignupIgnoresAnEmailTheCallerSendsTests(ApiTestCase):
    def test_another_persons_number_does_not_become_an_email_address(self):
        victim = make_registered(password="victim-pass-1", email=VICTIM, phone_number=VICTIM)
        guest = make_guest()

        signup = self.post("/v1/auth/signup", {
            "user_id": str(guest.user_id), "name": "Mallory", "phone_number": "9000000009",
            "email": VICTIM, "password": "attacker-pass-1", "gender": "women",
        })

        # What the app gets back is what it got before: it never sends an email.
        self.assertEqual(signup.status_code, 200)
        self.assertEqual(signup.json()["user"]["email"], "9000000009")
        self.assertFalse(User.objects.filter(email=VICTIM).exclude(pk=victim.pk).exists())
        login = self.post("/v1/auth/login", {"identifier": VICTIM, "password": "victim-pass-1"})
        self.assertEqual(login.json()["user"]["user_id"], str(victim.user_id))


class LoginTriesEveryAccountOfAnIdentifierTests(ApiTestCase):
    """Accounts that took a number as their email before sign-up stopped storing it."""

    def squatter(self, days_ago, **fields):
        fields = fields or {"email": VICTIM, "phone_number": "9" + str(User.objects.count()).zfill(9)}
        account = make_registered(password="attacker-pass-1", **fields)
        User.objects.filter(pk=account.pk).update(joined_on=timezone.now() - timedelta(days=days_ago))
        return account

    def login(self, identifier=VICTIM, password="victim-pass-1"):
        return self.post("/v1/auth/login", {"identifier": identifier, "password": password})

    def test_the_owner_of_the_number_signs_in(self):
        for days in range(1, 13):  # more than login tries, all older than the account
            self.squatter(days_ago=days)
        victim = make_registered(password="victim-pass-1", email=VICTIM, phone_number=VICTIM)

        response = self.login()

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["user"]["user_id"], str(victim.user_id))

    def test_an_account_found_only_by_email_signs_in_behind_another(self):
        self.squatter(days_ago=30, email="riya@example.com", user_id=FIRST_ID)
        victim = make_registered(password="victim-pass-1", email="riya@example.com", phone_number=VICTIM)

        response = self.login(identifier="riya@example.com")

        self.assertEqual(response.json()["user"]["user_id"], str(victim.user_id))

    def test_a_google_account_with_the_number_does_not_stand_in_the_way(self):
        # complete-google-profile can give any account this number; such accounts have no password.
        User.objects.create(
            user_id=FIRST_ID, name="G", email="g@example.com", phone_number=VICTIM, password="", google_id="g-1"
        )
        victim = make_registered(password="victim-pass-1", email="v@example.com", phone_number=VICTIM)

        response = self.login()

        self.assertEqual(response.json()["user"]["user_id"], str(victim.user_id))

    def test_the_answers_are_the_ones_the_app_knows(self):
        self.squatter(days_ago=1)
        make_registered(password="victim-pass-1", email=VICTIM, phone_number=VICTIM)

        wrong = self.login(password="not-anybodys-password")
        unknown = self.login(identifier="9999999990")

        self.assertEqual((wrong.status_code, wrong.json()), (401, {"error": "Invalid password."}))
        self.assertEqual((unknown.status_code, unknown.json()), (404, {"error": "User not found. Please signup."}))
