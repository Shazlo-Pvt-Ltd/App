from io import StringIO
from unittest import mock

from django.core import mail
from django.core.management import call_command
from django.test import override_settings

from api.models.action_model import Action
from api.models.brand_model import Brand
from api.models.cart_model import Cart
from api.models.item_variants_model import ItemVariant
from api.models.order_model import Order

from .helpers import ApiTestCase, make_account, make_guest, make_item

ADDRESS = {
    "address_line": "12 Satellite Road",
    "landmark": "Near Iscon Mall",
    "city": "Ahmedabad",
    "state": "Gujarat",
    "pincode": "380015",
}


@mock.patch("api.views.cart_views.update_model")
class BagSizeTests(ApiTestCase):
    def test_bag_offers_standard_sizes_and_stores_the_pick(self, _update_model):
        user = make_guest()
        item = make_item()
        self.post("/v1/cart/add/", {"user_id": str(user.user_id), "item_id": str(item.item_id)})

        bag = self.client.get(f"/v1/cart/{user.user_id}/").json()["items"]
        self.assertEqual(bag[0]["sizes"], ["XS", "S", "M", "L", "XL", "XXL"])
        self.assertIsNone(bag[0]["size"])

        response = self.post("/v1/cart/set-size/", {"user_id": str(user.user_id), "item_id": str(item.item_id), "size": "M"})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.client.get(f"/v1/cart/{user.user_id}/").json()["items"][0]["size"], "M")

    def test_items_with_variants_offer_their_own_sizes(self, _update_model):
        user = make_guest()
        item = make_item()
        for size in ["28", "30", "32"]:
            ItemVariant.objects.create(item=item, size=size, stock_quant=3)
        self.post("/v1/cart/add/", {"user_id": str(user.user_id), "item_id": str(item.item_id)})

        bag = self.client.get(f"/v1/cart/{user.user_id}/").json()["items"]
        self.assertEqual(bag[0]["sizes"], ["28", "30", "32"])
        response = self.post("/v1/cart/set-size/", {"user_id": str(user.user_id), "item_id": str(item.item_id), "size": "M"})
        self.assertEqual(response.status_code, 400)

    def test_adding_twice_keeps_one_and_counts_once(self, _update_model):
        """Bag quantity is the order quantity: a double tap must not order two."""
        user = make_guest()
        item = make_item()
        for _ in range(2):
            self.post("/v1/cart/add/", {"user_id": str(user.user_id), "item_id": str(item.item_id)})

        bag = self.client.get(f"/v1/cart/{user.user_id}/").json()["items"]
        self.assertEqual([row["quantity"] for row in bag], [1])
        self.assertEqual(Action.objects.filter(user=user, like_status="2").count(), 1)
        user.refresh_from_db()
        self.assertIn(str(item.item_id), user.seen_items)

    def test_set_size_for_an_item_not_in_the_bag_is_404(self, _update_model):
        user = make_guest()
        Cart.objects.create(user=user, items=[])
        item = make_item()
        response = self.post("/v1/cart/set-size/", {"user_id": str(user.user_id), "item_id": str(item.item_id), "size": "M"})
        self.assertEqual(response.status_code, 404)


@override_settings(
    ORDERS_FALLBACK_EMAIL="orders@shazlo.test",
    ORDERS_BCC_EMAIL="",
    STORE_ORDER_EMAILS={},
    DEFAULT_FROM_EMAIL="Shazlo Orders <orders@shazlo.test>",
)
class CashOnDeliveryTests(ApiTestCase):
    def setUp(self):
        super().setUp()
        self.user = make_account()
        self.brand = Brand.objects.create(
            poc_name="Kalki", email="hello@kalki.test", phone="9999999999", password="x", brand_name="Kalki Studio"
        )
        self.kurta = make_item("Ajrakh Kurta", store="Kalki Studio", price_value=2550.0, brand_id=self.brand)
        self.shirt = make_item("Grey Muse Shirt", store="Bonkers Corner", price_value=1799.0)
        Cart.objects.create(user=self.user, items=[
            {"item_id": str(self.kurta.item_id), "quantity": 1, "size": "L"},
            {"item_id": str(self.shirt.item_id), "quantity": 1, "size": "M"},
            {"item_id": str(make_item("Kept in bag").item_id), "quantity": 1},
        ])

    def order(self, **overrides):
        body = {
            "user_id": str(self.user.user_id),
            "name": "Riya Shah",
            "phone": "+91 98765 43210",
            "address": ADDRESS,
            "items": [
                {"item_id": str(self.kurta.item_id), "size": "L", "quantity": 1},
                {"item_id": str(self.shirt.item_id), "size": "M", "quantity": 2},
            ],
        }
        body.update(overrides)
        return self.post("/v1/order/cod/", body)

    def test_one_order_and_one_email_per_store(self):
        response = self.order()

        self.assertEqual(response.status_code, 201, response.content)
        data = response.json()
        self.assertEqual(data["total_amount"], "6148.00")
        self.assertEqual(len(data["orders"]), 2)
        self.assertTrue(all(o["brand_notified"] for o in data["orders"]))
        self.assertTrue(all(o["order_number"].startswith("SHZ-") for o in data["orders"]))

        by_recipient = {message.to[0]: message for message in mail.outbox}
        self.assertEqual(set(by_recipient), {"hello@kalki.test", "orders@shazlo.test"})

        brand_email = by_recipient["hello@kalki.test"]
        self.assertIn("cash on delivery", brand_email.subject)
        for expected in ["Riya Shah", "+91 98765 43210", "12 Satellite Road", "Near Iscon Mall",
                         "380015", "Ajrakh Kurta: size L x 1", "₹2,550"]:
            self.assertIn(expected, brand_email.body)
        self.assertNotIn("Grey Muse Shirt", brand_email.body)

        unmapped = by_recipient["orders@shazlo.test"]
        self.assertTrue(unmapped.subject.startswith("[Forward to Bonkers Corner]"))
        self.assertIn("Grey Muse Shirt: size M x 2", unmapped.body)
        self.assertIn("₹3,598", unmapped.body)

    def test_ordered_items_leave_the_bag_and_count_as_purchases(self):
        self.order()

        left = [entry["item_id"] for entry in Cart.objects.get(user=self.user).items]
        self.assertEqual(len(left), 1)
        self.assertNotIn(str(self.kurta.item_id), left)
        self.assertEqual(Action.objects.filter(user=self.user, like_status="purchase").count(), 2)

    @override_settings(STORE_ORDER_EMAILS={"bonkers corner": "orders@bonkers.test"})
    def test_store_email_setting_routes_scraped_stores(self):
        self.order()
        self.assertIn("orders@bonkers.test", [m.to[0] for m in mail.outbox])
        self.assertFalse(any(m.subject.startswith("[Forward") for m in mail.outbox))

    def test_guests_must_sign_in(self):
        guest = make_guest()
        response = self.order(user_id=str(guest.user_id))
        self.assertEqual(response.status_code, 403)
        self.assertEqual(Order.objects.count(), 0)

    def test_every_item_needs_a_valid_size(self):
        no_size = self.order(items=[{"item_id": str(self.kurta.item_id), "quantity": 1}])
        bad_size = self.order(items=[{"item_id": str(self.kurta.item_id), "size": "XXXL", "quantity": 1}])
        self.assertEqual(no_size.status_code, 400)
        self.assertEqual(bad_size.status_code, 400)
        self.assertEqual(Order.objects.count(), 0)
        self.assertEqual(mail.outbox, [])

    def test_phone_and_address_are_required(self):
        self.assertEqual(self.order(phone="123").status_code, 400)
        self.assertEqual(self.order(address={"city": "Ahmedabad"}).status_code, 400)

    def test_unknown_item_is_rejected(self):
        response = self.order(items=[{"item_id": "8a0d9a3e-0000-4000-8000-000000000000", "size": "M"}])
        self.assertEqual(response.status_code, 400)

    def test_failed_email_keeps_the_order_and_can_be_resent(self):
        with mock.patch("django.core.mail.EmailMessage.send", side_effect=OSError("smtp down")):
            response = self.order()

        self.assertEqual(response.status_code, 201, response.content)
        self.assertFalse(any(o["brand_notified"] for o in response.json()["orders"]))
        self.assertEqual(Order.objects.filter(brand_notified_at__isnull=True).count(), 2)

        out = StringIO()
        call_command("send_order_emails", stdout=out, stderr=StringIO())

        self.assertIn("2 sent, 0 not sent", out.getvalue())
        self.assertEqual(Order.objects.filter(brand_notified_at__isnull=True).count(), 0)
        self.assertEqual(len(mail.outbox), 2)

    def test_a_brand_signed_up_under_a_store_name_does_not_get_its_orders(self):
        """Seller signup is open: matching by name leaked customers' addresses."""
        Brand.objects.create(
            poc_name="Impostor", email="impostor@evil.test", phone="1", password="x", brand_name="Bonkers Corner"
        )
        self.order()
        recipients = [m.to[0] for m in mail.outbox]
        self.assertNotIn("impostor@evil.test", recipients)
        self.assertIn("orders@shazlo.test", recipients)

    def test_retrying_a_placed_order_does_not_order_twice(self):
        first = self.order()
        retry = self.order()

        self.assertEqual(first.status_code, 201)
        self.assertEqual(retry.status_code, 409, retry.content)
        self.assertIn("no longer in your bag", retry.json()["error"])
        self.assertEqual(Order.objects.count(), 2)
        self.assertEqual(len(mail.outbox), 2)

    def test_items_must_be_in_the_bag(self):
        outside = make_item("Never bagged", store="Kalki Studio")
        response = self.order(items=[{"item_id": str(outside.item_id), "size": "M", "quantity": 1}])
        self.assertEqual(response.status_code, 409)
        self.assertEqual(Order.objects.count(), 0)

    def test_display_prices_with_a_prefix_are_read_correctly(self):
        """"RS. 5,900.00" used to become 0.59 in the app and fail on the server."""
        bijoi = make_item("Bijoi Saree", store="Bijoi", price_value=None)
        type(bijoi).objects.filter(pk=bijoi.pk).update(price="RS. 5,900.00")
        Cart.objects.filter(user=self.user).update(items=[{"item_id": str(bijoi.item_id), "quantity": 1, "size": "M"}])

        bag = self.client.get(f"/v1/cart/{self.user.user_id}/").json()["items"]
        self.assertEqual(bag[0]["unit_price"], "5900.00")

        response = self.order(items=[{"item_id": str(bijoi.item_id), "size": "M", "quantity": 1}])
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.json()["total_amount"], "5900.00")

    def test_old_checkout_orders_are_not_labelled_cash_on_delivery(self):
        response = self.post("/v1/order-db/", {
            "user_id": str(self.user.user_id), "user_name": "Riya", "item_ids": [str(self.kurta.item_id)],
            "total_amount": "2550", **ADDRESS,
        })
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(Order.objects.get().payment_method, "razorpay")

    def test_order_history_lists_the_order(self):
        """This used to raise AttributeError: Item has no `name`."""
        self.order()
        response = self.client.get(f"/v1/order/user/{self.user.user_id}")
        self.assertEqual(response.status_code, 200)
        titles = sorted(t for order in response.json() for t in order["items"])
        self.assertEqual(titles, ["Ajrakh Kurta", "Grey Muse Shirt"])
