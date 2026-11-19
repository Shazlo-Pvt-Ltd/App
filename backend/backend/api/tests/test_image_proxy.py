"""D1: /v1/items/getimage fetches only https URLs on the catalogue's image hosts.

requests.get is replaced in every test, so nothing here touches the network.
"""

import io
from unittest import mock
from urllib.parse import quote

import requests
from django.test import SimpleTestCase

CLOUDINARY = "https://res.cloudinary.com/shazlo/image/upload/v1712345678/abc123.jpg"
ZARA = "https://static.zara.net/assets/public/c74e/0f12/112b45ca9a0b/a214faf57181/04772283608-p/04772283608-p.jpg?ts=1"
MNS = "https://assets.digitalcontent.marksandspencer.app/image/upload/w_550,h_715,q_auto,f_auto,e_sharpen/SD_01_T43_4"

REFUSED = {
    "http, not https": "http://res.cloudinary.com/shazlo/image/upload/v1/a.jpg",
    "cloud metadata address": "https://169.254.169.254/latest/meta-data/",
    "loopback": "https://127.0.0.1/admin/",
    "localhost": "https://localhost:8000/v1/order/all",
    "internal service name": "https://shz-pg:5432/",
    "unknown host": "https://evil.example/a.jpg",
    "allowed name as a subdomain": "https://res.cloudinary.com.evil.example/shazlo/image/upload/a.jpg",
    "allowed name in the path": "https://evil.example/res.cloudinary.com/shazlo/image/upload/a.jpg",
    "userinfo trick": "https://res.cloudinary.com@evil.example/shazlo/image/upload/a.jpg",
    "backslash trick": "https://evil.example\\@res.cloudinary.com/shazlo/image/upload/a.jpg",
    "tab in the host": "https://res.cloudinary.com\t.evil.example/shazlo/image/upload/a.jpg",
    "non-default port": "https://res.cloudinary.com:8443/shazlo/image/upload/a.jpg",
    "file scheme": "file:///etc/passwd",
    "no scheme": "//res.cloudinary.com/shazlo/image/upload/a.jpg",
    "relative path": "/on/demandware.static/Sites-mnsindia-Site/-/default/images/online_exclusive.png",
    "cloudinary fetch (fetches any URL)": "https://res.cloudinary.com/demo/image/fetch/https://evil.example/a.jpg",
    "cloudinary raw upload": "https://res.cloudinary.com/demo/raw/upload/page.html",
    "dot segments into fetch": "https://res.cloudinary.com/demo/image/upload/../fetch/https://evil.example/a.jpg",
    "encoded dot segments": "https://res.cloudinary.com/demo/image/upload/%2e%2e/fetch/https://evil.example/a.jpg",
    "M&S fetch": "https://assets.digitalcontent.marksandspencer.app/image/fetch/https://evil.example/a.jpg",
}


def fake_response(status=200, body=b"\xff\xd8\xff image bytes", headers=None, url=CLOUDINARY):
    resp = requests.Response()
    resp.status_code = status
    resp.headers.update(headers or {})
    resp.raw = io.BytesIO(body)
    resp.url = url
    return resp


def getimage(client, url):
    return client.get("/v1/items/getimage?url=" + quote(url, safe=""))


class ImageProxyRefusesTests(SimpleTestCase):
    def test_refused_urls_are_never_fetched(self):
        for label, url in REFUSED.items():
            with self.subTest(label), mock.patch("requests.get", return_value=fake_response()) as get:
                resp = getimage(self.client, url)
                self.assertEqual(resp.status_code, 400)
                get.assert_not_called()

    def test_redirect_to_another_host_is_not_followed(self):
        redirect = fake_response(302, b"", {"Location": "https://169.254.169.254/latest/meta-data/"})
        with mock.patch("requests.get", side_effect=[redirect, fake_response()]) as get:
            resp = getimage(self.client, CLOUDINARY)

        self.assertEqual(resp.status_code, 500)
        self.assertEqual(get.call_count, 1)
        self.assertIs(get.call_args.kwargs.get("allow_redirects"), False)

    def test_response_larger_than_the_cap_is_refused(self):
        try:
            from api.utils.image_proxy import MAX_BYTES
        except ImportError:  # code without the cap: still run, and fail on the status below
            MAX_BYTES = 10 * 1024 * 1024

        declared = fake_response(headers={"Content-Length": str(MAX_BYTES + 1)})
        streamed = fake_response(body=b"\0" * (MAX_BYTES + 1))  # no Content-Length
        for label, upstream in (("declared", declared), ("streamed", streamed)):
            with self.subTest(label), mock.patch("requests.get", return_value=upstream):
                resp = getimage(self.client, CLOUDINARY)
                self.assertEqual(resp.status_code, 500)
                self.assertLess(len(resp.content), 1000)

    def test_fetch_has_a_timeout(self):
        with mock.patch("requests.get", return_value=fake_response()) as get:
            self.assertEqual(getimage(self.client, CLOUDINARY).status_code, 200)

        timeout = get.call_args.kwargs.get("timeout")
        self.assertIsNotNone(timeout)

    def test_upstream_error_text_is_not_returned(self):
        with mock.patch("requests.get", side_effect=requests.exceptions.ConnectionError("internal detail 10.0.0.7")):
            resp = getimage(self.client, CLOUDINARY)

        self.assertEqual(resp.status_code, 500)
        self.assertNotIn("10.0.0.7", resp.content.decode())


class ImageProxyStillServesCatalogueImagesTests(SimpleTestCase):
    def test_catalogue_hosts_are_served(self):
        for url in (CLOUDINARY, ZARA, MNS):
            with self.subTest(url), mock.patch("requests.get", return_value=fake_response(body=b"img:" + url.encode())) as get:
                resp = getimage(self.client, url)
                self.assertEqual(resp.status_code, 200)
                self.assertEqual(resp["Content-Type"], "image/jpeg")
                self.assertEqual(resp.content, b"img:" + url.encode())
                self.assertEqual(get.call_args.args[0], url)

    def test_redirect_within_the_allow_list_is_followed(self):
        target = "https://res.cloudinary.com/shazlo/image/upload/v2/abc123.jpg"
        redirect = fake_response(301, b"", {"Location": target})
        with mock.patch("requests.get", side_effect=[redirect, fake_response(body=b"moved")]) as get:
            resp = getimage(self.client, CLOUDINARY)

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.content, b"moved")
        self.assertEqual([c.args[0] for c in get.call_args_list], [CLOUDINARY, target])

    def test_upstream_404_is_still_500(self):
        with mock.patch("requests.get", return_value=fake_response(404, b"not found")):
            self.assertEqual(getimage(self.client, CLOUDINARY).status_code, 500)

    def test_missing_url_is_still_400(self):
        self.assertEqual(self.client.get("/v1/items/getimage").status_code, 400)

    def test_extra_hosts_from_the_environment(self):
        from api.utils import image_proxy

        url = "https://cdn.example-store.com/products/a.jpg"
        with mock.patch.object(image_proxy, "EXTRA_IMAGE_HOSTS", frozenset({"cdn.example-store.com"})):
            with mock.patch("requests.get", return_value=fake_response()):
                self.assertEqual(getimage(self.client, url).status_code, 200)
        with mock.patch("requests.get", return_value=fake_response()) as get:
            self.assertEqual(getimage(self.client, url).status_code, 400)
            get.assert_not_called()
