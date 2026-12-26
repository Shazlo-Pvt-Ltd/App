"""One save to closets does a bounded amount of work.

/v1/closets/add-item/ recorded a swipe and trained the shared model once for every member of every
closet id sent, so one request repeating an id wrote thousands of rows.
"""

import uuid
from unittest import mock

from api.models.action_model import Action
from api.models.closets_model import Closet
from api.models.user_model import User
from api.tests.helpers import ApiTestCase, make_account, make_item

PATH = "/v1/closets/add-item/"


@mock.patch("api.views.closets_views.train_model")
class SaveToClosetsTests(ApiTestCase):
    def setUp(self):
        super().setUp()
        self.riya = make_account(phone="9000000001")
        self.asha = make_account(phone="9000000002")
        self.item = make_item()

    def closet(self, *members):
        closet = Closet.objects.create(name="Trip")
        closet.users.add(*members)
        return closet

    def save(self, *closet_ids):
        return self.post(PATH, {
            "closet_ids": [str(i) for i in closet_ids], "item_id": str(self.item.item_id),
            "preference_vector": [1.0, 0.0, 0.0], "user_id": str(self.riya.user_id),
        })

    def assert_nothing_saved(self, closet):
        self.assertFalse(closet.items.exists())
        self.assertFalse(Action.objects.exists())

    def test_a_save_records_one_swipe_for_each_member_and_trains_once(self, train):
        shared, own = self.closet(self.riya, self.asha), self.closet(self.riya)

        response = self.save(shared.closet_id, own.closet_id)

        self.assertEqual(
            (response.status_code, response.json()),
            (200, {"message": "Item added to 2 closet(s) and synced for all collaborators"}),
        )
        self.assertEqual([list(c.items.all()) for c in (shared, own)], [[self.item], [self.item]])
        saved = Action.objects.values_list("user_id", "item_id", "like_status")
        self.assertCountEqual(saved, [(u.user_id, self.item.item_id, "1.5") for u in (self.riya, self.asha)])
        for user in User.objects.all():
            self.assertEqual(user.seen_items, [str(self.item.item_id)])
        train.assert_called_once()

    def test_an_id_sent_many_times_is_one_closet(self, train):
        closet = self.closet(self.riya, self.asha)

        response = self.save(*[closet.closet_id] * 300)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(Action.objects.count(), 2)
        train.assert_called_once()

    def test_too_many_closets_at_once_are_refused(self, train):
        closets = [self.closet(self.riya) for _ in range(51)]

        response = self.save(*[c.closet_id for c in closets])

        self.assertEqual(response.status_code, 400)
        self.assertIn("error", response.json())
        self.assert_nothing_saved(closets[0])
        train.assert_not_called()
        self.assertEqual(self.save(*[c.closet_id for c in closets[:50]]).status_code, 200)

    def test_a_closet_that_is_gone_does_not_stop_the_others(self, train):
        # The app does not read the answer, so refusing every closet would lose the save silently.
        closet = self.closet(self.riya)

        response = self.save(uuid.uuid4(), closet.closet_id)

        self.assertEqual(
            (response.status_code, response.json()),
            (200, {"message": "Item added to 1 closet(s) and synced for all collaborators"}),
        )
        self.assertEqual(list(closet.items.all()), [self.item])

    def test_a_save_to_closets_that_are_all_gone_saves_nothing(self, train):
        closet = self.closet(self.riya)

        response = self.save(uuid.uuid4())

        self.assertEqual((response.status_code, response.json()), (400, {"error": "Not found"}))
        self.assert_nothing_saved(closet)
        train.assert_not_called()
