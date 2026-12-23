"""No route in api/urls.py answers missing, wrong-typed or hostile input with a 500."""

import base64
import json
import logging
import os
import runpy
import shutil
import tempfile
import threading
import uuid
from datetime import timedelta
from unittest import mock, skipIf

import joblib
from django.conf import settings
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connections, transaction
from django.test import SimpleTestCase, TestCase, TransactionTestCase, override_settings

from api import urls
from api.models.action_model import Action
from api.models.brand_model import Brand
from api.models.cart_model import Cart
from api.models.closets_model import Closet
from api.models.items_model import Item
from api.models.order_model import Order
from api.models.user_model import User
from api.tests.auth_helpers import make_guest, make_registered, post_json
from api.utils.item_cache import ITEM_CACHE
from api.utils.log_filters import DropQueryString
from api.views.user_views import link_google_account
from model import recommendation_model

VECTOR = [0.5] * 512

# Bodies that are not a JSON object holding storable values. Each must be a 4xx on every route.
BAD_BODIES = {
    "list": "[1, 2]",
    "string": '"x"',
    "number": "1",
    "null": "null",
    "truncated": "{",
    "deeply nested list": "[" * 100000 + "]" * 100000,
    "deeply nested object": '{"a":' * 100000 + "1" + "}" * 100000,
    "nested below the recursion limit": '{"name": ' + "[" * 100 + "]" * 100 + "}",
    "NUL": json.dumps({"user_id": "a\x00b", "name": "a\x00b", "email": "a\x00b", "item_ids": ["a\x00"]}),
    "surrogate": '{"name": "\\ud800", "email": "\\ud800", "identifier": "\\ud800", "password": "x"}',
    "infinity": '{"name": 1e999, "user_id": 1e999, "quantity": 1e999}',
    "oversized": '{"name": "' + "a" * 3_000_000 + '"}',
}

WRONG_VALUES = [
    None, "", "abc", 0, -1, 7, 10 ** 30, 2.5, True, False, [], [None], ["abc"], [1], [{}], {}, {"a": 1},
    "x" * 300, "' OR 1=1 --", str(uuid.UUID(int=0)), "nan", [1e308] * 512, ["x"] * 512, [1, 2], [[1] * 512],
]


class TempModelMixin:
    """Training writes the model file, so point it at a copy."""

    def setUp(self):
        super().setUp()
        directory = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, directory, ignore_errors=True)
        path = os.path.join(directory, "saved_model.pkl")
        shutil.copy(settings.BASE_DIR / "model" / "saved_model.pkl", path)
        for target, value in (
            ("model.recommendation_model.MODEL_PATH", path),
            ("api.views.recommendation_views.TRAIN_COUNT_PATH", os.path.join(directory, "train_count.txt")),
        ):
            patcher = mock.patch(target, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        ITEM_CACHE["items"] = None
        self.addCleanup(ITEM_CACHE.update, items=None)


# Real password hashing costs most of a second, and these walks hash thousands of times.
@override_settings(PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"])
class Seeded(TempModelMixin, TestCase):
    def setUp(self):
        super().setUp()
        self.client.raise_request_exception = False  # a crash shows up as status 500
        self.items = [
            Item.objects.create(
                title=f"Item {i}", store="Zara", price="100", price_value=100.0, gender="",
                image_url="https://static.zara.net/a.jpg", product_category="tops", embedding=VECTOR,
            )
            for i in range(3)
        ]
        self.item = str(self.items[0].item_id)
        self.user = make_registered(password="pass-12345", phone_number="9000000001", email="9000000001")
        self.user_id = str(self.user.user_id)
        # An account made by Google sign-in has no preference vector.
        self.google_user = User.objects.create(name="G", email="g@example.com", google_id="g-1", password="")
        self.closet = Closet.objects.create(name="C")
        self.closet.users.add(self.user)
        self.closet.items.add(self.items[0])
        Cart.objects.create(user=self.user, items=[{"item_id": self.item, "quantity": 1}])

    def post(self, path, body):
        return post_json(self.client, "/v1/" + path, body)

    def valid_bodies(self):
        user, item, closet = self.user_id, self.item, str(self.closet.closet_id)
        return {
            "auth/signup": {"user_id": str(make_guest().user_id), "name": "N", "phone_number": "9111111111",
                            "password": "pw123456", "gender": "men", "date_of_birth": "2000-01-31"},
            "auth/login": {"identifier": "9000000001", "password": "pass-12345", "user_id": str(make_guest().user_id)},
            "auth/shadow": {},
            "auth/delete": {"user_id": str(uuid.uuid4())},
            "auth/google-login": {"id_token": "a.b.c", "user_id": str(make_guest().user_id)},
            "auth/complete-google-profile": {"user_id": str(self.google_user.user_id), "gender": "men",
                                             "phone_number": "9222222222"},
            "user/swipes": {"user_id": user, "item_id": item, "like_status": True, "item_embedding": VECTOR,
                            "preference_vector": VECTOR},
            "items/getinitial": {"userid": user, "preference_vector": VECTOR, "min_price": 1, "max_price": 1000,
                                 "brands": ["Zara"], "products": ["tops"], "gender": "women", "exclude_ids": [item]},
            "items/discover_similar": {"user_id": user, "closet_id": closet},
            "user/calculatevector": {"user_id": user, "preference_vector": VECTOR},
            "user/update_rewards": {"user_id": user, "dwell_time": 5, "clicks": 3, "shadow": False},
            "user/mark_seen_bulk": {"user_id": user, "item_ids": [item]},
            "user/register_fcm": {"user_id": user, "token": "tok"},
            "closets/create/": {"user_id": user, "name": "Mine"},
            "closets/add-item/": {"closet_ids": [closet], "item_id": item, "preference_vector": VECTOR},
            "closets/add-collab": {"closet_id": closet, "user_id": str(make_guest().user_id)},
            "closets/delete": {"closet_id": str(uuid.uuid4()), "user_id": user},
            "closets/add-to-cart": {"user_id": user, "closet_id": closet, "item_ids": [item]},
            "closets/delete-item": {"user_id": user, "closet_id": closet, "item_ids": [item]},
            "cart/add/": {"user_id": user, "item_id": item, "quantity": 1},
            "cart/remove/": {"user_id": user, "item_id": item},
            "cart/set-size/": {"user_id": user, "item_id": item, "size": "M"},
            "liked-items/remove/": {"user_id": user, "item_id": item},
            "order/cod/": {"user_id": user, "name": "N", "phone": "9876543210",
                           "address": {"address_line": "a", "city": "c", "state": "s", "pincode": "1"},
                           "items": [{"item_id": item, "size": "M", "quantity": 1}]},
            "address/": {"user_id": user, "address_line": "12 road", "city": "c", "state": "s", "pincode": "560001",
                         "landmark": "l"},
            "order": {"amount": 1000},
            "verify-payment/": {"razorpay_order_id": "o", "razorpay_payment_id": "p", "razorpay_signature": "s"},
            "order-db/": {"user_id": user, "user_name": "N", "item_ids": [item], "total_amount": 100,
                          "address_line": "a", "city": "c", "state": "s", "pincode": "1", "landmark": "l"},
            "seller-signup/": {"poc_name": "P", "email": "s2@example.com", "phone": "9", "password": "pw123456",
                               "brand_name": "B", "address": "a", "store_logo_url": "", "upi_id": "u@x",
                               "store_banner_url": "", "bank_account_number": "1", "ifsc_code": "I"},
            "seller-login/": {"email": "nobody@example.com", "password": "pass-12345"},
        }


# The routes without a JSON body.
GET_ROUTES = [
    "liked-items/<str:user_id>/", "closets/<str:user_id>/", "cart/<uuid:user_id>/", "address/<uuid:user_id>/",
    "order/user/<uuid:user_id>", "items/getimage", "razorpay-checkout/",
]


class EveryRouteTests(Seeded):
    def setUp(self):
        super().setUp()
        # Nothing here may reach Google or Razorpay.
        for target, kwargs in (
            ("google.oauth2.id_token.verify_oauth2_token", {"side_effect": ValueError("bad")}),
            ("api.views.razorpay_views.client.order.create",
             {"return_value": {"id": "order_1", "amount": 1000, "currency": "INR"}}),
        ):
            patcher = mock.patch(target, **kwargs)
            patcher.start()
            self.addCleanup(patcher.stop)

    def isolated(self, request, *args, **kwargs):
        """Undo each request. A refused write would otherwise break the test's transaction."""
        with transaction.atomic():
            response = request(*args, **kwargs)
            transaction.set_rollback(True)
        return response

    def test_every_route_is_walked(self):
        walked = set(self.valid_bodies()) | set(GET_ROUTES)
        self.assertEqual({str(p.pattern) for p in urls.urlpatterns} - walked, set())

    def test_bad_bodies(self):
        for route in self.valid_bodies():
            if route == "auth/shadow":  # reads no body
                continue
            for label, body in BAD_BODIES.items():
                with self.subTest(route=route, body=label):
                    resp = self.isolated(self.client.post, "/v1/" + route, data=body, content_type="application/json")
                    self.assertGreaterEqual(resp.status_code, 400)
                    self.assertLess(resp.status_code, 500)

    def test_wrong_and_missing_fields(self):
        bodies = self.valid_bodies()
        for route, base in bodies.items():
            for field in base:
                variants = [("missing", {k: v for k, v in base.items() if k != field})]
                variants += [(repr(value)[:30], {**base, field: value}) for value in WRONG_VALUES]
                for label, body in variants:
                    with self.subTest(route=route, field=field, value=label):
                        resp = self.isolated(self.post, route, body)
                        self.assertLess(resp.status_code, 500, resp.content[:200])

    def test_form_bodies(self):
        for route, base in self.valid_bodies().items():
            for value in ("abc", "a\x00b"):
                with self.subTest(route=route, value=value):
                    resp = self.isolated(self.client.post, "/v1/" + route, data={field: value for field in base})
                    self.assertLess(resp.status_code, 500, resp.content[:200])

    def test_uploaded_files_in_place_of_fields(self):
        for route, base in self.valid_bodies().items():
            for field in base:
                body = {key: value if isinstance(value, str) else json.dumps(value) for key, value in base.items()}
                body[field] = SimpleUploadedFile("a.bin", b"\xff\x00PNG")
                with self.subTest(route=route, field=field):
                    resp = self.isolated(self.client.post, "/v1/" + route, data=body)
                    self.assertGreaterEqual(resp.status_code, 400)
                    self.assertLess(resp.status_code, 500, resp.content[:200])

    def test_path_values(self):
        values = [self.user_id, str(uuid.uuid4()), "abc", "1", "%00", "a%00b", "x" * 500, "%F0%9F%98%80", "'%20OR%201=1"]
        for route in GET_ROUTES[:5]:
            for value in values:
                path = "/v1/" + route.replace("<str:user_id>", value).replace("<uuid:user_id>", value)
                with self.subTest(path=path[:80]):
                    self.assertLess(self.isolated(self.client.get, path).status_code, 500)


class SpecialStateTests(EveryRouteTests):
    """Well-formed requests about unusual rows: nothing filled in, no vector, another shape."""

    # The walks above already run once.
    test_every_route_is_walked = test_bad_bodies = test_wrong_and_missing_fields = None
    test_form_bodies = test_path_values = test_uploaded_files_in_place_of_fields = None

    def test_every_route_with_bare_users_items_and_closets(self):
        bare = Item.objects.create(title="Bare", image_url="", price="", price_value=None, store="", embedding=None)
        odd = Item.objects.create(title="Odd", image_url="x", price="free", embedding=VECTOR)
        empty_user = User.objects.create(name="", password="")
        empty_closet = Closet.objects.create(name="")
        bare_closet = Closet.objects.create(name="B")
        bare_closet.items.add(bare, odd)
        bare_closet.users.add(self.user, self.google_user, empty_user)
        Cart.objects.create(user=self.google_user, items=[{"item_id": str(bare.item_id)}, {"item_id": "gone"}, {}])
        for user in (self.google_user, empty_user):
            Action.objects.create(user=user, item=bare, like_status="True")
        users = [self.google_user, empty_user, make_guest()]
        swaps = [(str(u.user_id), str(i.item_id), str(c.closet_id))
                 for u in users for i in (bare, odd) for c in (bare_closet, empty_closet)]
        for user_id, item_id, closet_id in swaps:
            old = {self.user_id: user_id, self.item: item_id, str(self.closet.closet_id): closet_id}
            for route, body in self.valid_bodies().items():
                text = json.dumps(body)
                for before, after in old.items():
                    text = text.replace(before, after)
                with self.subTest(route=route, user=user_id[:4], item=item_id[:4], closet=closet_id[:4]):
                    resp = self.isolated(self.client.post, "/v1/" + route, data=text, content_type="application/json")
                    self.assertLess(resp.status_code, 500, resp.content[:200])
            for route in GET_ROUTES[:5]:
                path = "/v1/" + route.replace("<str:user_id>", user_id).replace("<uuid:user_id>", user_id)
                with self.subTest(path=path):
                    self.assertLess(self.isolated(self.client.get, path).status_code, 500)


class NormalClientTests(Seeded):
    """Requests the app itself can send that used to crash."""

    def test_a_google_account_without_a_vector_can_swipe(self):
        resp = self.post("user/swipes", {
            "user_id": str(self.google_user.user_id), "item_id": self.item, "like_status": True,
            "item_embedding": VECTOR, "preference_vector": None,
        })

        self.assertEqual(resp.status_code, 201)
        self.google_user.refresh_from_db()
        self.assertEqual(self.google_user.seen_items, [self.item])

    def test_a_google_account_without_a_vector_can_fill_the_bag(self):
        resp = self.post("cart/add/", {"user_id": str(self.google_user.user_id), "item_id": self.item})

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["item"]["quantity"], 1)

    def test_a_google_account_without_a_vector_can_save_to_a_closet(self):
        self.closet.users.add(self.google_user)
        resp = self.post("closets/add-item/", {
            "closet_ids": [str(self.closet.closet_id)], "item_id": str(self.items[1].item_id),
            "preference_vector": None,
        })

        self.assertEqual(resp.status_code, 200)

    def test_the_feed_is_empty_once_everything_is_seen(self):
        User.objects.filter(pk=self.user.pk).update(seen_items=[str(i.item_id) for i in self.items])

        resp = self.post("items/getinitial", {"userid": self.user_id, "preference_vector": VECTOR})

        self.assertEqual((resp.status_code, resp.json()), (200, []))

    def test_the_feed_works_for_a_missing_or_deleted_user(self):
        for body in ({"preference_vector": VECTOR}, {"userid": str(uuid.uuid4()), "preference_vector": VECTOR}):
            with self.subTest(body=list(body)):
                resp = self.post("items/getinitial", body)

                self.assertEqual(resp.status_code, 200)
                self.assertEqual(len(resp.json()), 3)

    def test_an_old_bad_seen_id_does_not_break_discover(self):
        User.objects.filter(pk=self.user.pk).update(seen_items=["None", "abc", self.item])

        resp = self.post("items/discover_similar", {"user_id": self.user_id, "closet_id": str(self.closet.closet_id)})

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(len(resp.json()), 2)

    def test_mark_seen_stores_only_ids(self):
        resp = self.post("user/mark_seen_bulk", {"user_id": self.user_id, "item_ids": [self.item, None, "abc"]})

        self.assertEqual(resp.status_code, 200)
        self.user.refresh_from_db()
        self.assertEqual(self.user.seen_items, [self.item])

    def test_deleted_things_are_404(self):
        closet = str(self.closet.closet_id)
        for route, body in (
            ("items/discover_similar", {"user_id": str(uuid.uuid4()), "closet_id": closet}),
            ("closets/add-to-cart", {"user_id": str(uuid.uuid4()), "closet_id": closet, "item_ids": [self.item]}),
            ("user/mark_seen_bulk", {"user_id": str(uuid.uuid4()), "item_ids": [self.item]}),
            ("user/update_rewards", {"user_id": str(uuid.uuid4()), "dwell_time": 5, "clicks": 3}),
            ("user/swipes", {"user_id": str(uuid.uuid4()), "item_id": self.item, "like_status": True}),
        ):
            with self.subTest(route=route):
                self.assertEqual(self.post(route, body).status_code, 404)

    def test_recalculating_with_an_item_that_has_no_embedding(self):
        bare = Item.objects.create(title="Bare", store="Zara", price="1", image_url="https://static.zara.net/b.jpg")
        Action.objects.create(user=self.user, item=bare, like_status="True")

        resp = self.post("user/calculatevector", {"user_id": self.user_id})

        self.assertEqual(resp.status_code, 400)

    def test_an_order_with_an_unknown_item_is_not_half_saved(self):
        body = self.valid_bodies()["order-db/"]
        body["item_ids"] = [self.item, str(uuid.uuid4())]

        resp = self.post("order-db/", body)

        self.assertEqual(resp.status_code, 404)
        self.assertFalse(Order.objects.exists())

    def test_a_valid_order_is_saved_with_its_items(self):
        resp = self.post("order-db/", self.valid_bodies()["order-db/"])

        self.assertEqual(resp.status_code, 201)
        order = Order.objects.get(order_id=resp.json()["order_id"])
        self.assertEqual([str(i.item_id) for i in order.items.all()], [self.item])

    def test_a_taken_seller_email_is_400_even_when_the_first_check_misses_it(self):
        body = self.valid_bodies()["seller-signup/"]
        self.assertEqual(self.post("seller-signup/", body).status_code, 201)

        with mock.patch("django.db.models.query.QuerySet.exists", return_value=False):
            resp = self.post("seller-signup/", body)

        self.assertEqual(resp.status_code, 400)
        self.assertEqual(Brand.objects.count(), 1)

    def test_an_oversized_seller_body_is_400(self):
        body = json.dumps({"email": "a" * 3_000_000})
        for route in ("seller-signup/", "seller-login/"):
            with self.subTest(route=route):
                resp = self.client.post("/v1/" + route, data=body, content_type="application/json")

                self.assertEqual(resp.status_code, 400)


class PhoneNumbersStayOutOfTheLogTests(Seeded):
    def test_sign_up_and_profile_completion_do_not_print_the_number(self):
        import contextlib
        import io

        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.post("auth/signup", {"user_id": str(make_guest().user_id), "name": "N",
                                      "phone_number": "9876512340", "password": "pw123456", "gender": "men"})
            self.post("auth/complete-google-profile", {"user_id": str(self.google_user.user_id),
                                                       "gender": "men", "phone_number": "9876512341"})

        self.assertNotIn("987651234", out.getvalue())

    def test_ids_that_act_as_passwords_are_not_printed(self):
        import contextlib
        import io

        # Without authentication, whoever reads a user_id or a closet id can use it.
        out = io.StringIO()
        closet_id = str(self.closet.closet_id)
        with contextlib.redirect_stdout(out):
            self.post("user/calculatevector", {"user_id": self.user_id, "preference_vector": VECTOR})
            self.post("closets/add-item/", {"closet_ids": [closet_id], "item_id": self.item,
                                            "preference_vector": VECTOR})

        self.assertNotIn(self.user_id, out.getvalue())
        self.assertNotIn(closet_id, out.getvalue())

    def test_gunicorn_logs_the_path_without_its_query_string(self):
        line = runpy.run_path(str(settings.BASE_DIR / "gunicorn.conf.py"))["access_log_format"]

        for atom in ("%(r)s", "%(q)s", "%(f)s"):  # request line, query string, referer
            self.assertNotIn(atom, line)
        self.assertIn("%(U)s", line)

    @skipIf(os.name == "nt", "gunicorn does not import on Windows")
    def test_a_request_cannot_add_lines_to_the_gunicorn_log(self):
        from gunicorn.config import Config

        conf = runpy.run_path(str(settings.BASE_DIR / "gunicorn.conf.py"))
        config = Config()
        for name in ("accesslog", "access_log_format", "logger_class"):
            if name in conf:
                config.set(name, conf[name])
        logger = config.logger_class(config)
        environ = {
            "REQUEST_METHOD": "GET",
            "SERVER_PROTOCOL": "HTTP/1.1",
            "REMOTE_ADDR": "10.0.0.1",
            # gunicorn percent-decodes PATH_INFO and the Basic user name.
            "RAW_URI": "/v1/cart/%0AFORGED?mno=9876512340",
            "PATH_INFO": "/v1/cart/\nFORGED",
            "QUERY_STRING": "mno=9876512340",
            "HTTP_AUTHORIZATION": "Basic " + base64.b64encode(b"bob\nFORGED:x").decode(),
        }
        response = mock.Mock(status="404 Not Found", sent=179, headers=[])

        with mock.patch.object(logger.access_log, "info") as info:
            logger.access(response, mock.Mock(headers=[]), environ, timedelta(seconds=1))

        template, atoms = info.call_args.args
        line = template % atoms
        self.assertNotIn("\n", line)
        self.assertNotIn("9876512340", line)
        self.assertIn('"GET /v1/cart/%0AFORGED HTTP/1.1" 404', line)

    def test_runserver_logs_the_path_without_its_query_string(self):
        record = logging.LogRecord(
            "django.server", logging.INFO, __file__, 1, '"%s" %s %s',
            ("GET /v1/razorpay-checkout/?name=A&mno=9876512340 HTTP/1.1", "200", "10"), None,
        )

        self.assertTrue(DropQueryString().filter(record))

        self.assertEqual(record.getMessage(), '"GET /v1/razorpay-checkout/ HTTP/1.1" 200 10')
        self.assertIn("drop_query_string", settings.LOGGING["loggers"]["django.server"]["filters"])


def in_threads(count, work):
    errors = []
    start = threading.Barrier(count)

    def run(i):
        try:
            start.wait(timeout=30)
            work(i)
        except Exception as error:  # reported by the test
            errors.append(repr(error))
        finally:
            connections.close_all()

    threads = [threading.Thread(target=run, args=(i,)) for i in range(count)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    return errors


class ModelFileConcurrencyTests(TempModelMixin, SimpleTestCase):
    def test_concurrent_swipes_do_not_read_a_half_written_model(self):
        def work(_):
            for _ in range(10):
                recommendation_model.update_model(VECTOR, VECTOR, 1)

        self.assertEqual(in_threads(8, work), [])
        self.assertEqual(joblib.load(recommendation_model.MODEL_PATH).n_features_in_, 1024)


class GoogleSignInRaceTests(TransactionTestCase):
    def test_simultaneous_first_sign_ins_make_one_account(self):
        def work(_):
            link_google_account(None, "race-sub", "race@example.com", "Race")

        self.assertEqual(in_threads(8, work), [])
        self.assertEqual(User.objects.filter(google_id="race-sub").count(), 1)
