from datetime import timedelta
from unittest import mock

from django.utils import timezone

from api.models.action_model import Action
from api.models.user_model import User
from api.services.interactions import action_type

from .helpers import ApiTestCase, make_account, make_guest, make_item


class ActionTypeTests(ApiTestCase):
    def test_stored_values_map_to_weight_names(self):
        self.assertEqual(action_type(True), "swipe_right")
        self.assertEqual(action_type("True"), "swipe_right")
        self.assertEqual(action_type("False"), "dislike")
        self.assertEqual(action_type("1.5"), "save")
        self.assertEqual(action_type("2"), "add_to_cart")
        self.assertEqual(action_type("unlike"), "unlike")
        self.assertEqual(action_type("purchase"), "purchase")


class RecalculateVectorTests(ApiTestCase):
    def test_actions_move_the_vector(self):
        """Before the fix every stored action weighed 0 and this returned 400."""
        user = make_guest()
        liked = make_item("Liked", embedding=[1.0, 0.0, 0.0])
        disliked = make_item("Disliked", embedding=[0.0, 1.0, 0.0])
        Action.objects.create(user=user, item=liked, like_status="True")
        Action.objects.create(user=user, item=liked, like_status="2")
        Action.objects.create(user=user, item=disliked, like_status="False")

        response = self.post("/v1/user/calculatevector", {"user_id": str(user.user_id)})

        self.assertEqual(response.status_code, 200, response.content)
        vector = response.json()["new_vector"]
        self.assertGreater(vector[0], 0.5)
        self.assertLess(vector[1], 0)

    def test_unlike_cancels_a_like(self):
        user = make_guest()
        item = make_item(embedding=[1.0, 0.0, 0.0])
        other = make_item("Other", embedding=[0.0, 0.0, 1.0])
        Action.objects.create(user=user, item=item, like_status="True")
        Action.objects.create(user=user, item=item, like_status="unlike")
        Action.objects.create(user=user, item=other, like_status="True")

        vector = self.post("/v1/user/calculatevector", {"user_id": str(user.user_id)}).json()["new_vector"]

        self.assertAlmostEqual(vector[0], 0.0, places=3)
        self.assertGreater(vector[2], 0.9)


class FeedTests(ApiTestCase):
    def feed(self, user_id, **extra):
        body = {"userid": str(user_id), "preference_vector": [1.0, 0.0, 0.0], "gender": "women", **extra}
        return self.post("/v1/items/getinitial", body)

    def test_fallback_batch_is_15_not_3(self):
        user = make_guest()
        for n in range(20):
            make_item(f"Item {n}", embedding=[1.0, n / 20, 0.0])

        response = self.feed(user.user_id)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(len(response.json()), 15)

    def test_each_user_gets_the_items_closest_to_their_own_preference(self):
        def pointing(at):  # the size of the real embeddings, which the model was trained on
            return [1.0 if i == at else 0.0 for i in range(512)]

        user = make_guest()
        items = [make_item(f"Item {n}", embedding=pointing(n)) for n in range(20)]

        for wanted in (3, 17):
            with self.subTest(wanted=wanted):
                response = self.feed(user.user_id, preference_vector=pointing(wanted))

                self.assertEqual(response.json()[0]["item_id"], str(items[wanted].item_id))

    def test_everything_seen_is_an_empty_list_not_a_500(self):
        user = make_guest()
        items = [make_item(f"Item {n}") for n in range(3)]
        User.objects.filter(pk=user.pk).update(seen_items=[str(i.item_id) for i in items])

        response = self.feed(user.user_id)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json(), [])

    def test_include_seen_serves_seen_items_again_but_not_the_deck(self):
        user = make_guest()
        items = [make_item(f"Item {n}") for n in range(3)]
        User.objects.filter(pk=user.pk).update(seen_items=[str(i.item_id) for i in items])

        response = self.feed(user.user_id, include_seen=True, exclude_ids=[str(items[0].item_id)])

        returned = {row["item_id"] for row in response.json()}
        self.assertEqual(returned, {str(items[1].item_id), str(items[2].item_id)})

    def test_unknown_user_gets_items_not_a_500(self):
        make_item()
        response = self.feed("8a0d9a3e-0000-4000-8000-000000000000")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(len(response.json()), 1)


def act(user, item, like_status, minutes_ago):
    """Create an Action with an explicit time: Windows clocks can tie two creates."""
    action = Action.objects.create(user=user, item=item, like_status=like_status)
    Action.objects.filter(pk=action.pk).update(liked_at=timezone.now() - timedelta(minutes=minutes_ago))


class LikedItemsTests(ApiTestCase):
    def liked_ids(self, user):
        response = self.client.get(f"/v1/liked-items/{user.user_id}/")
        self.assertEqual(response.status_code, 200, response.content)
        return [row["item_id"] for row in response.json()]

    def test_no_likes_is_an_empty_list(self):
        self.assertEqual(self.liked_ids(make_guest()), [])

    @mock.patch("api.views.action_views.train_model")
    def test_remove_hides_the_item_until_liked_again(self, update_model):
        user = make_guest()
        item = make_item()
        act(user, item, "True", minutes_ago=10)
        self.assertEqual(self.liked_ids(user), [str(item.item_id)])

        response = self.post("/v1/liked-items/remove/", {"user_id": str(user.user_id), "item_id": str(item.item_id)})

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.liked_ids(user), [])
        self.assertTrue(Action.objects.filter(user=user, item=item, like_status="unlike").exists())
        update_model.assert_called_once()

        act(user, item, "True", minutes_ago=-1)
        self.assertEqual(self.liked_ids(user), [str(item.item_id)])

    def test_newest_like_first(self):
        user = make_guest()
        older, newer = make_item("Older"), make_item("Newer")
        act(user, older, "True", minutes_ago=5)
        act(user, newer, "True", minutes_ago=1)
        self.assertEqual(self.liked_ids(user), [str(newer.item_id), str(older.item_id)])

    def test_other_users_likes_are_not_listed(self):
        user, other = make_guest(), make_account()
        Action.objects.create(user=other, item=make_item(), like_status="True")
        self.assertEqual(self.liked_ids(user), [])

    @mock.patch("api.views.action_views.train_model")
    def test_removing_twice_counts_once(self, update_model):
        user = make_guest()
        item = make_item()
        act(user, item, "True", minutes_ago=10)
        body = {"user_id": str(user.user_id), "item_id": str(item.item_id)}

        self.post("/v1/liked-items/remove/", body)
        second = self.post("/v1/liked-items/remove/", body)

        self.assertEqual(second.status_code, 200)
        self.assertEqual(Action.objects.filter(user=user, like_status="unlike").count(), 1)
        update_model.assert_called_once()

    def test_removing_a_never_liked_item_records_nothing(self):
        user = make_guest()
        item = make_item()
        self.post("/v1/liked-items/remove/", {"user_id": str(user.user_id), "item_id": str(item.item_id)})
        self.assertFalse(Action.objects.filter(user=user).exists())

    def test_remove_rejects_bad_ids(self):
        response = self.post("/v1/liked-items/remove/", {"user_id": "nope", "item_id": "nope"})
        self.assertEqual(response.status_code, 400)
