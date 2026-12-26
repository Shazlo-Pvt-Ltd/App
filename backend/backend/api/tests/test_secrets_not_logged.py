"""E1 and E2: secrets must not be printed to the server log (Render keeps stdout)."""

import contextlib
import io
from unittest import mock

from django.test import TestCase

from api.tests.auth_helpers import make_registered, post_json


class LoginDoesNotLogPasswordTests(TestCase):
    def test_login_does_not_print_the_password(self):
        password = "pw-that-must-not-be-logged-81f3"
        user = make_registered(password=password)

        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            resp = post_json(self.client, "/v1/auth/login", {"identifier": user.phone_number, "password": password})

        self.assertEqual(resp.status_code, 200)
        self.assertNotIn(password, out.getvalue())

    def test_failed_login_does_not_print_the_password(self):
        user = make_registered(password="right-pass-123")
        wrong = "wrong-pw-that-must-not-be-logged-29c1"

        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            resp = post_json(self.client, "/v1/auth/login", {"identifier": user.phone_number, "password": wrong})

        self.assertEqual(resp.status_code, 401)
        self.assertNotIn(wrong, out.getvalue())


class RewardsDoNotLogTheCallersTextTests(TestCase):
    def test_a_request_cannot_write_its_own_log_lines(self):
        forged = 'x\n10.0.0.1 - - "GET /admin/" 200'

        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            resp = post_json(self.client, "/v1/user/update_rewards", {"shadow": forged})

        self.assertEqual(resp.status_code, 201)
        self.assertEqual(out.getvalue(), "")


class UploaderDoesNotLogApiKeyTests(TestCase):
    def test_upload_does_not_print_the_cloudinary_api_key(self):
        from api.utils import uploader

        self.assertTrue(uploader.api_key, "set CLOUDINARY_API_KEY for this test to mean anything")
        url = "https://res.cloudinary.com/shazlo/image/upload/v1/a.jpg"

        out = io.StringIO()
        with mock.patch("cloudinary.uploader.upload", return_value={"secure_url": url}), contextlib.redirect_stdout(out):
            result = uploader.upload_image_to_cloudinary("https://example.com/a.jpg")

        self.assertEqual(result, url)
        self.assertNotIn(str(uploader.api_key), out.getvalue())
