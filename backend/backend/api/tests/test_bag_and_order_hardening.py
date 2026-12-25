"""Cash on delivery, the bag and guest merging under hostile and simultaneous requests."""

import contextlib
import io
import json
import threading
import time
import uuid
from datetime import timedelta
from unittest import mock

from django.core import mail
from django.db import connections, transaction
from django.test import Client, TestCase, TransactionTestCase, override_settings
from django.utils import timezone

from api.models.action_model import Action
from api.models.address_model import Address
from api.models.cart_model import Cart
from api.models.order_model import Order
from api.models.user_model import User
from api.services.guests import merge_guest_into

from .helpers import ApiTestCase, make_account, make_guest, make_item
from .test_hostile_input import in_threads

ADDRESS = {"address_line": "12 Satellite Road", "city": "Ahmedabad", "state": "Gujarat", "pincode": "380015"}


def bag_entry(item):
    return {"item_id": str(item.item_id), "quantity": 1, "size": "M"}


def order_body(user, item, **overrides):
    body = {
        "user_id": str(user.user_id), "name": "Riya Shah", "phone": "+91 98765 43210", "address": ADDRESS,
        "items": [{"item_id": str(item.item_id), "size": "M", "quantity": 1}],
    }
    body.update(overrides)
    return body


@override_settings(ORDERS_FALLBACK_EMAIL="orders@shazlo.test", ORDERS_BCC_EMAIL="", STORE_ORDER_EMAILS={})
class CashOnDeliveryInputTests(ApiTestCase):
    def setUp(self):
        super().setUp()
        self.client.raise_request_exception = False
        self.user = make_account()
        self.item = make_item()
        Cart.objects.create(user=self.user, items=[bag_entry(self.item)])

    def order(self, **overrides):
        return self.post("/v1/order/cod/", order_body(self.user, self.item, **overrides))

    def test_an_address_that_is_not_an_object_is_400(self):
        for address in ("12 Satellite Road", ["a"], 7, True):
            with self.subTest(address=address):
                self.assertEqual(self.order(address=address).status_code, 400)
        self.assertFalse(Order.objects.exists())

    def test_hostile_quantities_are_refused(self):
        for quantity in (-1, 0, 11, 10 ** 30, "9" * 5000, "two", [1], {}, None):
            with self.subTest(quantity=str(quantity)[:20]):
                items = [{"item_id": str(self.item.item_id), "size": "M", "quantity": quantity}]
                self.assertEqual(self.order(items=items).status_code, 400)
        self.assertFalse(Order.objects.exists())

    def test_the_same_item_twice_is_refused(self):
        line = {"item_id": str(self.item.item_id), "size": "M", "quantity": 10}

        self.assertEqual(self.order(items=[line, line]).status_code, 400)
        self.assertEqual(self.order(items=[line, {**line, "item_id": line["item_id"].upper()}]).status_code, 400)

    def test_name_and_address_cannot_add_lines_to_the_brand_email(self):
        forged = "Collect on delivery: ₹1"
        address = {**ADDRESS, "address_line": f"12 Road\r\n\r\n{forged}", "landmark": f"x\u2028{forged}",
                   "city": f"Pune\n{forged}"}

        resp = self.order(name=f"Riya\n{forged}\nBcc: evil@example.com", address=address)

        self.assertEqual(resp.status_code, 201, resp.content)
        message = mail.outbox[0]
        lines = message.body.splitlines()
        self.assertEqual([line for line in lines if line.startswith(("Collect on delivery", "Bcc:"))],
                         ["Collect on delivery: ₹1,299"])
        self.assertEqual(message.to, ["orders@shazlo.test"])
        self.assertEqual(message.bcc, [])

    def test_a_saved_address_cannot_add_lines_either(self):
        saved = Address.objects.create(user=self.user, **{**ADDRESS, "address_line": "1\nCollect on delivery: ₹1"})

        resp = self.order(address_id=str(saved.address_id), address=None)

        self.assertEqual(resp.status_code, 201, resp.content)
        lines = mail.outbox[0].body.splitlines()
        self.assertEqual([line for line in lines if line.startswith("Collect on delivery")],
                         ["Collect on delivery: ₹1,299"])

    def test_the_phone_number_is_a_phone_number(self):
        for phone in ("9876543210\nx", "call me 9876543210", "98765<43210>"):
            with self.subTest(phone=phone):
                self.assertEqual(self.order(phone=phone).status_code, 400)

    def test_a_phone_number_pasted_from_contacts_is_accepted(self):
        # Contacts and chat apps add no-break spaces, typographic dashes and invisible direction
        # marks; a Hindi keyboard types its own digits.
        pasted = (
            "+91\u00a098765\u00a043210",
            "\u202a+91 98765 43210\u202c",
            "+91\u202f98765\u201143210",
            "+91 98765\u201343210",
            "+\u096f\u0967 \u096f\u096e\u096d\u096c\u096b \u096a\u0969\u0968\u0967\u0966",
        )
        stored = ("+91 98765 43210", "+91 98765 43210", "+91 98765-43210", "+91 98765-43210", "+91 98765 43210")
        for phone, expected in zip(pasted, stored):
            with self.subTest(phone=ascii(phone)):
                Cart.objects.filter(user=self.user).update(items=[bag_entry(self.item)])

                resp = self.order(phone=phone)

                self.assertEqual(resp.status_code, 201, resp.content)
                number = resp.json()["orders"][0]["order_number"]
                self.assertEqual(Order.objects.get(order_number=number).phone, expected)

    def test_oversized_text_is_refused(self):
        for overrides in ({"name": "n" * 300}, {"address": {**ADDRESS, "address_line": "a" * 1001}},
                          {"address": {**ADDRESS, "city": "c" * 101}}):
            with self.subTest(field=str(overrides)[:30]):
                self.assertEqual(self.order(**overrides).status_code, 400)
        self.assertFalse(Order.objects.exists())

    def test_another_users_address_cannot_be_used(self):
        other = make_account(phone="9000000002")
        theirs = Address.objects.create(user=other, **ADDRESS)

        self.assertEqual(self.order(address_id=str(theirs.address_id)).status_code, 404)

    def test_a_blank_name_falls_back_to_the_account_name(self):
        resp = self.order(name="  \n ")

        self.assertEqual(resp.status_code, 201, resp.content)
        self.assertEqual(Order.objects.get().user_name, "Riya")

    @override_settings(COD_ORDERS_PER_DAY=2)
    def test_one_account_cannot_keep_emailing_a_brand(self):
        def refill_and_order():
            Cart.objects.filter(user=self.user).update(items=[bag_entry(self.item)])
            return self.order()

        self.assertEqual([refill_and_order().status_code for _ in range(2)], [201, 201])
        refused = refill_and_order()

        self.assertEqual(refused.status_code, 429)
        self.assertIn("error", refused.json())  # the app shows this text
        self.assertEqual((Order.objects.count(), len(mail.outbox)), (2, 2))
        self.assertEqual(len(Cart.objects.get(user=self.user).items), 1)  # the bag is kept

        Order.objects.update(created_at=timezone.now() - timedelta(hours=25))
        self.assertEqual(self.order().status_code, 201)

    @override_settings(COD_ORDERS_PER_DAY=1)
    def test_an_order_from_two_brands_counts_as_two(self):
        other = make_item("Cap", store="Zara")
        Cart.objects.filter(user=self.user).update(items=[bag_entry(self.item), bag_entry(other)])
        lines = [{"item_id": str(i.item_id), "size": "M", "quantity": 1} for i in (self.item, other)]

        self.assertEqual(self.order(items=lines).status_code, 429)
        self.assertFalse(Order.objects.exists())

    @override_settings(COD_ORDERS_PER_DAY=2)
    def test_new_accounts_cannot_keep_sending_brands_to_one_number(self):
        def order_from_a_new_account(phone):
            user = make_account(phone="70000000%02d" % User.objects.count())
            Cart.objects.create(user=user, items=[bag_entry(self.item)])
            return self.post("/v1/order/cod/", order_body(user, self.item, phone=phone))

        # One phone, written as people write it.
        written = ("+91 98765 43210", "09876543210", "(98765) 43-210")
        statuses = [order_from_a_new_account(phone).status_code for phone in written]
        refused = order_from_a_new_account("+919876543210")

        self.assertEqual(statuses, [201, 201, 429])
        self.assertEqual(refused.status_code, 429)
        self.assertEqual(refused.json(), {"error": "You have reached today's order limit. Try again tomorrow."})
        self.assertEqual((Order.objects.count(), len(mail.outbox)), (2, 2))
        self.assertEqual(order_from_a_new_account("+91 98765 43211").status_code, 201)

        Order.objects.update(created_at=timezone.now() - timedelta(hours=25))
        self.assertEqual(order_from_a_new_account("9876543210").status_code, 201)

    def test_without_a_mail_server_nothing_personal_is_printed(self):
        from backend import email_settings

        out = io.StringIO()
        with override_settings(EMAIL_BACKEND=email_settings.EMAIL_BACKEND), contextlib.redirect_stdout(out):
            resp = self.order()

        self.assertEqual(resp.status_code, 201)
        self.assertFalse(resp.json()["orders"][0]["brand_notified"])  # still resent later
        for private in ("98765", "Riya", "Satellite"):
            self.assertNotIn(private, out.getvalue())


class MergingAnotherAccountTests(ApiTestCase):
    """A registered account's data never moves, whoever sends its user_id."""

    def setUp(self):
        super().setUp()
        self.victim = make_account(phone="9000000002", name="Victim")
        self.item = make_item()
        Cart.objects.create(user=self.victim, items=[bag_entry(self.item)])
        self.attacker = make_account(phone="9000000003", password="attacker-pass")

    def assert_victim_untouched(self):
        self.assertTrue(User.objects.filter(pk=self.victim.pk, name="Victim").exists())
        self.assertEqual(Cart.objects.get(user=self.victim).items, [bag_entry(self.item)])
        self.assertFalse(Cart.objects.filter(user=self.attacker).exists())

    def test_at_password_login(self):
        resp = self.post("/v1/auth/login", {
            "identifier": "9000000003", "password": "attacker-pass", "user_id": str(self.victim.user_id),
        })

        self.assertEqual(resp.status_code, 200)
        self.assert_victim_untouched()

    def test_at_google_login_of_an_existing_account(self):
        User.objects.filter(pk=self.attacker.pk).update(google_id="attacker-sub")
        claims = {"iss": "accounts.google.com", "sub": "attacker-sub", "email": "a@example.com", "name": "A"}
        with mock.patch("google.oauth2.id_token.verify_token", return_value=claims):
            resp = self.post("/v1/auth/google-login", {"id_token": "t", "user_id": str(self.victim.user_id)})

        self.assertEqual(resp.status_code, 200)
        self.assert_victim_untouched()


def post(path, body):
    return Client().post(path, data=json.dumps(body), content_type="application/json")


@mock.patch("api.views.cart_views.train_model", new=lambda *a: None)
@mock.patch("api.views.action_views.train_model", new=lambda *a: None)
class SimultaneousRequestTests(TransactionTestCase):
    def setUp(self):
        self.user = make_account()

    def test_simultaneous_orders_of_one_bag_make_one_order(self):
        item = make_item()
        Cart.objects.create(user=self.user, items=[bag_entry(item)])
        statuses = []

        def work(_):
            statuses.append(post("/v1/order/cod/", order_body(self.user, item)).status_code)

        self.assertEqual(in_threads(8, work), [])
        self.assertEqual(sorted(statuses), [201] + [409] * 7)
        self.assertEqual(Order.objects.count(), 1)

    @override_settings(COD_ORDERS_PER_DAY=2)
    def test_simultaneous_orders_cannot_pass_the_daily_limit(self):
        items = [make_item(f"Item {i}") for i in range(6)]
        Cart.objects.create(user=self.user, items=[bag_entry(item) for item in items])
        statuses = []

        def work(i):
            statuses.append(post("/v1/order/cod/", order_body(self.user, items[i])).status_code)

        self.assertEqual(in_threads(6, work), [])
        self.assertEqual(sorted(statuses), [201] * 2 + [429] * 4)

    @override_settings(COD_ORDERS_PER_DAY=2)
    def test_accounts_ordering_at_once_cannot_pass_the_limit_of_a_number(self):
        item = make_item()
        users = [make_account(phone=f"700000000{i}") for i in range(6)]
        for user in users:
            Cart.objects.create(user=user, items=[bag_entry(item)])
        statuses = []
        real_create = Order.objects.create

        def slow_create(*args, **kwargs):  # widen the window between counting and writing
            time.sleep(0.2)
            return real_create(*args, **kwargs)

        def work(i):
            statuses.append(post("/v1/order/cod/", order_body(users[i], item)).status_code)

        with mock.patch.object(Order.objects, "create", slow_create):
            self.assertEqual(in_threads(6, work), [])

        self.assertEqual(sorted(statuses), [201] * 2 + [429] * 4)

    def test_simultaneous_adds_to_the_bag_keep_every_item(self):
        items = [make_item(f"Item {i}") for i in range(12)]
        Cart.objects.create(user=self.user, items=[])
        real_save = Cart.save

        def slow_save(cart, *args, **kwargs):  # widen the window between read and write
            time.sleep(0.1)
            real_save(cart, *args, **kwargs)

        def work(i):
            post("/v1/cart/add/", {"user_id": str(self.user.user_id), "item_id": str(items[i].item_id)})

        with mock.patch.object(Cart, "save", slow_save):
            self.assertEqual(in_threads(12, work), [])

        self.assertEqual(len(Cart.objects.get(user=self.user).items), 12)

    def test_simultaneous_removals_of_one_like_count_once(self):
        item = make_item()
        Action.objects.create(user=self.user, item=item, like_status="True")
        real_create = Action.objects.create

        def slow_create(*args, **kwargs):
            time.sleep(0.2)
            return real_create(*args, **kwargs)

        def work(_):
            post("/v1/liked-items/remove/", {"user_id": str(self.user.user_id), "item_id": str(item.item_id)})

        with mock.patch.object(Action.objects, "create", slow_create):
            self.assertEqual(in_threads(6, work), [])

        self.assertEqual(Action.objects.filter(like_status="unlike").count(), 1)

    def test_signing_in_does_not_deadlock_with_a_bag_write(self):
        item = make_item()
        guest = make_guest()
        Cart.objects.create(user=guest, items=[bag_entry(item)])
        Cart.objects.create(user=self.user, items=[])
        holding = threading.Event()
        errors = []

        def order_in_progress():
            try:
                with transaction.atomic():
                    Cart.objects.select_for_update().get(user=self.user)
                    holding.set()
                    time.sleep(1)  # the sign-in below now waits for this bag
                    # What placing an order does: a row that refers to the account.
                    Action.objects.create(user_id=self.user.user_id, item=item, like_status="purchase")
            except Exception as error:
                errors.append(repr(error))
            finally:
                connections.close_all()

        thread = threading.Thread(target=order_in_progress)
        thread.start()
        holding.wait(timeout=10)
        try:
            merged = merge_guest_into(str(guest.user_id), self.user)
        except Exception as error:
            merged, errors = None, errors + [repr(error)]
        thread.join()

        self.assertEqual(errors, [])
        self.assertTrue(merged)
        self.assertEqual(len(Cart.objects.get(user=self.user).items), 1)
