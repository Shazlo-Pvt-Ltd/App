from unittest import mock

from api.models.action_model import Action
from api.models.address_model import Address
from api.models.cart_model import Cart
from api.models.closets_model import Closet
from api.models.user_model import User

from .helpers import ApiTestCase, make_account, make_guest, make_item


class LoginMergesGuestTests(ApiTestCase):
    def setUp(self):
        super().setUp()
        self.account = make_account()
        self.guest = make_guest()
        self.liked = make_item("Liked as guest")
        self.bagged = make_item("Bagged as guest")
        Action.objects.create(user=self.guest, item=self.liked, like_status="True")
        Cart.objects.create(user=self.guest, items=[{"item_id": str(self.bagged.item_id), "quantity": 1, "size": "S"}])
        self.closet = Closet.objects.create(name="Diwali looks")
        self.closet.users.add(self.guest)
        Address.objects.create(user=self.guest, address_line="7 Shanti Kunj", city="Ahmedabad", state="Gujarat", pincode="380054")
        User.objects.filter(pk=self.guest.pk).update(seen_items=["a", "b"], rewards=5)
        User.objects.filter(pk=self.account.pk).update(seen_items=["b", "c"], rewards=10)

    def login(self, guest_id):
        return self.post("/v1/auth/login", {
            "identifier": "9876543210", "password": "correct-horse", "user_id": str(guest_id),
        })

    def test_guest_data_moves_into_the_account(self):
        response = self.login(self.guest.user_id)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["user"]["user_id"], str(self.account.user_id))
        self.assertFalse(User.objects.filter(pk=self.guest.pk).exists())

        self.assertTrue(Action.objects.filter(user=self.account, item=self.liked).exists())
        bag = Cart.objects.get(user=self.account).items
        self.assertEqual(bag, [{"item_id": str(self.bagged.item_id), "quantity": 1, "size": "S"}])
        self.assertEqual(list(self.closet.users.all()), [self.account])
        self.assertEqual(Address.objects.filter(user=self.account).count(), 1)

        account = User.objects.get(pk=self.account.pk)
        self.assertEqual(account.seen_items, ["b", "c", "a"])
        self.assertEqual(account.rewards, 15)
        self.assertEqual(response.json()["user"]["rewards"], 15)

        liked = self.client.get(f"/v1/liked-items/{self.account.user_id}/").json()
        self.assertEqual([row["item_id"] for row in liked], [str(self.liked.item_id)])

    def test_bags_combine_without_duplicates(self):
        Cart.objects.create(user=self.account, items=[
            {"item_id": str(self.bagged.item_id), "quantity": 1},
            {"item_id": "already-there", "quantity": 1, "size": "M"},
        ])
        self.login(self.guest.user_id)
        bag = Cart.objects.get(user=self.account).items
        self.assertEqual(bag, [
            {"item_id": str(self.bagged.item_id), "quantity": 1, "size": "S"},
            {"item_id": "already-there", "quantity": 1, "size": "M"},
        ])

    def test_another_real_account_is_never_merged(self):
        other = make_account(phone="9000000000", name="Priya")
        Action.objects.create(user=other, item=self.liked, like_status="True")

        response = self.login(other.user_id)

        self.assertEqual(response.status_code, 200)
        self.assertTrue(User.objects.filter(pk=other.pk).exists())
        self.assertTrue(Action.objects.filter(user=other).exists())
        self.assertFalse(Action.objects.filter(user=self.account).exists())

    def test_wrong_password_merges_nothing(self):
        response = self.post("/v1/auth/login", {
            "identifier": "9876543210", "password": "wrong", "user_id": str(self.guest.user_id),
        })
        self.assertEqual(response.status_code, 401)
        self.assertTrue(User.objects.filter(pk=self.guest.pk).exists())

    def test_login_without_a_guest_id_still_works(self):
        response = self.post("/v1/auth/login", {"identifier": "9876543210", "password": "correct-horse"})
        self.assertEqual(response.status_code, 200)


class GoogleLoginMergesGuestTests(ApiTestCase):
    """Google sign-in to an account that already exists brings the guest's data along."""

    def setUp(self):
        super().setUp()
        self.item = make_item("Liked before sign-in")
        self.account = User.objects.create(
            name="Riya", email="riya@example.com", google_id="google-riya", is_shadow=False,
        )

    def google_login(self, user_id):
        claims = {"email": "riya@example.com", "name": "Riya", "sub": "google-riya"}
        with mock.patch("api.views.user_views.id_token.verify_oauth2_token", return_value=claims):
            return self.post("/v1/auth/google-login", {"id_token": "t", "user_id": str(user_id)})

    def test_guest_data_moves_into_the_existing_account(self):
        guest = make_guest()
        Action.objects.create(user=guest, item=self.item, like_status="True")

        response = self.google_login(guest.user_id)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["user"]["user_id"], str(self.account.user_id))
        self.assertFalse(User.objects.filter(pk=guest.pk).exists())
        self.assertTrue(Action.objects.filter(user=self.account, item=self.item).exists())

    def test_another_real_account_is_never_merged(self):
        other = make_account()
        Action.objects.create(user=other, item=self.item, like_status="True")

        response = self.google_login(other.user_id)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(User.objects.filter(pk=other.pk).exists())
        self.assertTrue(Action.objects.filter(user=other).exists())
        self.assertFalse(Action.objects.filter(user=self.account).exists())


class SignupTests(ApiTestCase):
    def signup(self, user_id, phone="9123456780"):
        return self.post("/v1/auth/signup", {
            "user_id": str(user_id), "name": "Neha", "phone_number": phone,
            "password": "pass-word-1", "gender": "female",
        })

    def test_signup_upgrades_the_guest_in_place(self):
        guest = make_guest()
        Action.objects.create(user=guest, item=make_item(), like_status="True")

        response = self.signup(guest.user_id)

        self.assertEqual(response.status_code, 200, response.content)
        user = User.objects.get(pk=guest.pk)
        self.assertEqual(user.name, "Neha")
        self.assertFalse(user.is_shadow)
        self.assertEqual(Action.objects.filter(user=user).count(), 1)

    def test_signup_cannot_overwrite_an_existing_account(self):
        account = make_account()
        response = self.signup(account.user_id)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(User.objects.get(pk=account.pk).name, "Riya")

    def test_an_account_with_a_blank_name_is_still_an_account(self):
        account = make_account(name="")
        response = self.signup(account.user_id, phone="9000000001")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(User.objects.get(pk=account.pk).phone_number, "9876543210")

    def test_phone_already_used_is_rejected(self):
        make_account(phone="9123456780")
        response = self.signup(make_guest().user_id, phone="9123456780")
        self.assertEqual(response.status_code, 409)
