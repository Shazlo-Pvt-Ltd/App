"""What the API shows to anyone: no route catalogue, no browsable pages, and no way to try admin
passwords without limit."""

import base64
import importlib

from django.contrib.auth import get_user_model
from django.core.cache import caches
from django.test import TestCase, override_settings
from django.urls import clear_url_caches

import backend.admin_login
import backend.urls
from api.tests.helpers import ApiTestCase

BROWSER = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"


class ApiDescriptionTests(TestCase):
    PATHS = ("/schema/", "/docs/", "/redoc/")

    def test_not_served_in_production(self):
        for path in self.PATHS:
            with self.subTest(path):
                self.assertEqual(self.client.get(path).status_code, 404)

    def test_served_on_a_developers_machine(self):
        def reload_urls():
            importlib.reload(backend.urls)
            clear_url_caches()

        self.addCleanup(reload_urls)
        with override_settings(DEBUG=True):
            reload_urls()
            for path in self.PATHS:
                with self.subTest(path):
                    self.assertEqual(self.client.get(path).status_code, 200)


class BrowsablePagesTests(ApiTestCase):
    def test_a_browser_gets_json_too(self):
        for path in ("/v1/auth/login", "/v1/items/getinitial", "/v1/closets/x/"):
            with self.subTest(path):
                resp = self.client.get(path, headers={"accept": BROWSER})
                self.assertEqual(resp["Content-Type"], "application/json")
                self.assertNotIn(b"<html", resp.content)

    def test_asking_for_a_page_by_name_gets_none(self):
        resp = self.client.get("/v1/auth/login?format=api")
        self.assertNotIn("html", resp["Content-Type"])

    def test_a_client_that_accepts_only_something_else_is_still_answered(self):
        """Such requests used to be answered (with a page for text/html), so they still are."""
        for accept in ("text/html", "image/webp,image/*"):
            with self.subTest(accept):
                resp = self.client.post(
                    "/v1/auth/login", data="{}", content_type="application/json",
                    headers={"accept": accept},
                )
                self.assertEqual(resp.status_code, 400)
                self.assertEqual(resp["Content-Type"], "application/json")

    def test_the_payment_page_still_opens(self):
        for accept in (BROWSER, "text/html"):
            resp = self.client.get("/v1/razorpay-checkout/", headers={"accept": accept})
            self.assertEqual(resp.status_code, 200)
            self.assertIn(b"checkout.razorpay.com", resp.content)


class AdminCookieTests(TestCase):
    def test_the_admin_cookies_only_travel_over_https(self):
        get_user_model().objects.create_superuser("boss", "boss@example.test", "the-right-one-1")
        page = self.client.get("/admin/login/")
        signed_in = self.client.post("/admin/login/", {"username": "boss", "password": "the-right-one-1"})

        self.assertTrue(page.cookies["csrftoken"]["secure"])
        self.assertTrue(signed_in.cookies["sessionid"]["secure"])


class AdminPasswordTests(ApiTestCase):
    LOGIN = "/admin/login/"

    def setUp(self):
        super().setUp()
        caches["admin_login"].clear()
        self.addCleanup(caches["admin_login"].clear)
        get_user_model().objects.create_superuser("boss", "boss@example.test", "the-right-one-1")

    def test_a_basic_header_says_nothing_about_the_password(self):
        """Wrong passwords used to get a 403 and the right one the normal answer."""
        answers = set()
        for password in ("wrong", "the-right-one-1"):
            header = base64.b64encode(f"boss:{password}".encode()).decode()
            resp = self.client.post(
                "/v1/auth/login", data="{}", content_type="application/json",
                headers={"authorization": f"Basic {header}"},
            )
            answers.add((resp.status_code, resp.content))
        self.assertEqual(len(answers), 1)
        self.assertEqual(answers.pop()[0], 400)

    def sign_in(self, password, username="boss"):
        return self.client.post(self.LOGIN, {"username": username, "password": password})

    def test_the_login_form_allows_a_few_attempts_then_refuses_even_the_right_password(self):
        for _ in range(backend.admin_login.ATTEMPTS):
            self.assertEqual(self.sign_in("wrong").status_code, 200)
        for password in ("wrong", "the-right-one-1"):
            resp = self.sign_in(password)
            self.assertEqual(resp.status_code, 429)
            self.assertGreater(int(resp["Retry-After"]), 0)
        self.assertEqual(self.client.get("/admin/").status_code, 302)  # not signed in

    def test_a_username_written_differently_is_the_same_username(self):
        for _ in range(backend.admin_login.ATTEMPTS):
            self.sign_in("wrong")
        self.assertEqual(self.sign_in("the-right-one-1", " boss ").status_code, 429)
        self.assertEqual(self.sign_in("the-right-one-1", "ｂｏｓｓ").status_code, 429)

    def test_other_usernames_are_not_locked(self):
        for _ in range(backend.admin_login.ATTEMPTS + 1):
            self.sign_in("wrong", "someone")
        self.assertEqual(self.sign_in("the-right-one-1").status_code, 302)
        self.assertEqual(self.client.get("/admin/").status_code, 200)

    def test_many_usernames_do_not_push_a_locked_one_out(self):
        for _ in range(backend.admin_login.ATTEMPTS):
            self.sign_in("wrong")
        for i in range(1000):
            backend.admin_login.attempt_allowed(f"name-{i}")
        self.assertEqual(self.sign_in("the-right-one-1").status_code, 429)

    def test_the_form_opens_and_odd_posts_do_not_crash(self):
        self.assertEqual(self.client.get(self.LOGIN).status_code, 200)
        self.assertEqual(self.client.post(self.LOGIN, {}).status_code, 200)
        self.assertEqual(self.client.post(self.LOGIN, {"username": "a\x00", "password": "x"}).status_code, 200)
        self.assertEqual(self.client.post(self.LOGIN, {"username": "x" * 10000, "password": "x"}).status_code, 200)
