"""Ways round the A1 and A2 guards: concurrent requests, and an account emptied through A4."""

import threading
from unittest import mock

from django.contrib.auth.hashers import check_password
from django.db import connections
from django.test import Client, TestCase, TransactionTestCase

from api.models.user_model import User
from api.tests.auth_helpers import make_guest, make_registered, post_json
from api.views import user_views

SIGNUP = "/v1/auth/signup"
GOOGLE_LOGIN = "/v1/auth/google-login"


def run_together(*calls):
    """Run each call in its own thread (and database connection); return results in order."""
    results = [None] * len(calls)

    def worker(index, call):
        try:
            results[index] = call(Client())
        finally:
            connections.close_all()

    threads = [threading.Thread(target=worker, args=(i, c)) for i, c in enumerate(calls)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(60)
    return results


def meeting_point(wrapped):
    """Hold each caller of ``wrapped`` until a second one arrives, or one second passes."""
    barrier = threading.Barrier(2)

    def inner(*args, **kwargs):
        try:
            barrier.wait(timeout=1)
        except threading.BrokenBarrierError:
            pass
        return wrapped(*args, **kwargs)

    return inner


def signup(user_id, phone, password):
    body = {"user_id": str(user_id), "name": "N", "phone_number": phone, "password": password, "gender": "women"}
    return lambda client: post_json(client, SIGNUP, body)


def google(token, user_id):
    return lambda client: post_json(client, GOOGLE_LOGIN, {"id_token": token, "user_id": str(user_id)})


def identities(**by_token):
    return mock.patch(
        "google.oauth2.id_token.verify_oauth2_token",
        side_effect=lambda token, *a, **k: {"sub": by_token[token], "email": f"{by_token[token]}@gmail.com", "name": "G"},
    )


class ConcurrentClaimTests(TransactionTestCase):
    def test_two_sign_ups_for_one_guest(self):
        guest = make_guest()

        # Both requests reach the point just after the "is this a guest" check together.
        with mock.patch.object(user_views, "embed_demographics", meeting_point(user_views.embed_demographics)):
            responses = run_together(
                signup(guest.user_id, "8111111111", "first-pass-1"),
                signup(guest.user_id, "8222222222", "second-pass-2"),
            )

        self.assertEqual(sorted(r.status_code for r in responses), [200, 409])
        winner = next(r for r in responses if r.status_code == 200)
        guest.refresh_from_db()
        self.assertEqual(guest.phone_number, winner.json()["user"]["phone_number"])

    def test_sign_up_and_google_login_for_one_guest(self):
        guest = make_guest()

        with identities(a="sub-a"), mock.patch.object(
            user_views, "embed_demographics", meeting_point(user_views.embed_demographics)
        ):
            signed_up, googled = run_together(signup(guest.user_id, "8111111111", "first-pass-1"), google("a", guest.user_id))

        guest.refresh_from_db()
        self.assertEqual(googled.status_code, 200)
        owners = [signed_up.status_code == 200, googled.json()["user"]["user_id"] == str(guest.user_id)]
        self.assertEqual(owners.count(True), 1, "only one of the two may take the guest account")

    def test_two_google_accounts_for_one_guest(self):
        guest = make_guest()

        with identities(a="sub-a", b="sub-b"), mock.patch.object(
            User, "save", meeting_point_on_google_save(User.save)
        ):
            responses = run_together(google("a", guest.user_id), google("b", guest.user_id))

        self.assertEqual([r.status_code for r in responses], [200, 200])
        ids = [r.json()["user"]["user_id"] for r in responses]
        self.assertNotEqual(ids[0], ids[1])
        for sub, user_id in zip(("sub-a", "sub-b"), ids):
            self.assertEqual(str(User.objects.get(google_id=sub).user_id), user_id)

    def test_the_same_google_login_twice_at_once(self):
        """A double tap must not create a second account: two rows with one google_id make
        every later login for that Google account fail."""
        guest = make_guest()
        first_saved = threading.Event()
        second_looked_up = threading.Event()
        real_save = User.save
        real_get = User.objects.get

        def save(user, *args, **kwargs):
            # The first request holds its merge until the second has found no such Google user.
            if user.google_id and not first_saved.is_set():
                second_looked_up.wait(timeout=2)
                real_save(user, *args, **kwargs)
                first_saved.set()
            else:
                real_save(user, *args, **kwargs)

        def get(*args, **kwargs):
            try:
                return real_get(*args, **kwargs)
            except User.DoesNotExist:
                if threading.current_thread().name == "second":
                    second_looked_up.set()
                    first_saved.wait(timeout=2)
                raise

        def second(client):
            threading.current_thread().name = "second"
            return google("a", guest.user_id)(client)

        with identities(a="sub-a"), mock.patch.object(User, "save", save), mock.patch.object(User.objects, "get", get):
            responses = run_together(google("a", guest.user_id), second)

        self.assertEqual([r.status_code for r in responses], [200, 200])
        self.assertEqual(User.objects.filter(google_id="sub-a").count(), 1)
        self.assertEqual({r.json()["user"]["user_id"] for r in responses}, {str(guest.user_id)})


def meeting_point_on_google_save(real_save):
    """meeting_point for User.save, only for the saves that attach a Google id to a row."""
    barrier = threading.Barrier(2)

    def save(user, *args, **kwargs):
        if user.google_id and not user._state.adding:
            try:
                barrier.wait(timeout=1)
            except threading.BrokenBarrierError:
                pass
        return real_save(user, *args, **kwargs)

    return save


class EmptiedAccountTests(TestCase):
    def test_wiping_the_phone_number_does_not_make_an_account_claimable(self):
        """A phone-only account (the first sign-up route made these, before guests existed) can
        have its phone number cleared through complete-google-profile (A4, still open). That
        must not turn it into a guest that sign-up or Google login may take over."""
        owner = make_registered(password="owner-pass-123", phone_number="9555555555")
        wiped = post_json(self.client, "/v1/auth/complete-google-profile", {"user_id": str(owner.user_id)})
        self.assertLess(wiped.status_code, 500)

        resp = post_json(
            self.client,
            SIGNUP,
            {"user_id": str(owner.user_id), "name": "X", "phone_number": "8000000009", "password": "attacker-pass"},
        )

        self.assertEqual(resp.status_code, 409)
        owner.refresh_from_db()
        self.assertEqual(owner.name, "Owner")
        self.assertTrue(check_password("owner-pass-123", owner.password))

        with identities(a="sub-attacker"):
            googled = google("a", owner.user_id)(self.client)
        self.assertNotEqual(googled.json()["user"]["user_id"], str(owner.user_id))
