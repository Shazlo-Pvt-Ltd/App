"""B4: joining a closet through its invite link must not reveal the other members' user_ids."""

from django.test import TestCase

from api.models.closets_model import Closet
from api.tests.auth_helpers import make_guest, make_registered, post_json


class ClosetMemberIdsTests(TestCase):
    def setUp(self):
        self.owner = make_registered()
        self.member = make_registered()
        self.closet = Closet.objects.create(name="Shared closet")
        self.closet.users.add(self.owner, self.member)
        self.caller = make_guest()  # anyone with the invite link

    def assert_no_member_ids(self, resp):
        for user in (self.owner, self.member):
            self.assertNotIn(str(user.user_id), resp.content.decode())

    def test_add_collab_does_not_return_member_ids(self):
        resp = post_json(
            self.client, "/v1/closets/add-collab", {"closet_id": str(self.closet.closet_id), "user_id": str(self.caller.user_id)}
        )

        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertNotIn("collaborators", body)
        self.assert_no_member_ids(resp)
        # What Closets.jsx reads, unchanged.
        self.assertEqual(body["already_member"], "False")
        self.assertEqual(body["closet_id"], str(self.closet.closet_id))
        self.assertEqual(body["name"], "Shared closet")
        self.assertEqual(body["items"], [])
        self.assertTrue(self.closet.users.filter(user_id=self.caller.user_id).exists())

        again = post_json(
            self.client, "/v1/closets/add-collab", {"closet_id": str(self.closet.closet_id), "user_id": str(self.caller.user_id)}
        )
        self.assertEqual(again.status_code, 200)
        self.assertEqual(again.json()["already_member"], "True")
        self.assertNotIn("collaborators", again.json())

    def test_join_then_leave_does_not_return_member_ids(self):
        self.closet.users.add(self.caller)

        resp = post_json(
            self.client, "/v1/closets/delete", {"closet_id": str(self.closet.closet_id), "user_id": str(self.caller.user_id)}
        )

        self.assertEqual(resp.status_code, 200)
        self.assertNotIn("remaining_users", resp.json())
        self.assert_no_member_ids(resp)
        self.assertFalse(self.closet.users.filter(user_id=self.caller.user_id).exists())
        self.assertEqual(self.closet.users.count(), 2)

    def test_last_member_leaving_still_deletes_the_closet(self):
        solo = Closet.objects.create(name="Solo")
        solo.users.add(self.owner)

        resp = post_json(self.client, "/v1/closets/delete", {"closet_id": str(solo.closet_id), "user_id": str(self.owner.user_id)})

        self.assertEqual(resp.status_code, 200)
        self.assertFalse(Closet.objects.filter(closet_id=solo.closet_id).exists())

    def test_an_error_from_an_invite_link_is_one_installed_apps_survive(self):
        """Closets.jsx in the store builds lists whatever comes back, unless it says the caller
        is already a member; a body without "items" then crashes the app."""
        caller = str(self.caller.user_id)
        cases = {
            "the closet was deleted": {"closet_id": "00000000-0000-0000-0000-000000000000", "user_id": caller},
            "the link is cut off": {"closet_id": str(self.closet.closet_id)[:20], "user_id": caller},
            "nothing sent": {},
        }
        for label, body in cases.items():
            with self.subTest(label):
                resp = post_json(self.client, "/v1/closets/add-collab", body)

                self.assertEqual(resp.status_code, 400)
                self.assertEqual(resp.json()["already_member"], "True")
                self.assertIn("error", resp.json())
                self.assert_no_member_ids(resp)
