"""The payment page pays into Shazlo's own Razorpay account, whatever its link says."""
from unittest.mock import patch

from django.test import SimpleTestCase

from api.views import razorpay_views


class CheckoutPageTests(SimpleTestCase):
    def page(self, query=''):
        response = self.client.get(f'/v1/razorpay-checkout/{query}')
        self.assertEqual(response.status_code, 200)
        return response.content.decode()

    def test_the_account_is_the_servers_not_the_links(self):
        with patch.object(razorpay_views, 'RAZORPAY_KEY_ID', 'rzp_test_ours'):
            html = self.page('?key=rzp_live_someone_else&amount=100&order_id=order_1')
        self.assertIn('rzp_test_ours', html)
        self.assertNotIn('someone_else', html)
        self.assertNotIn("get('key')", html)

    def test_a_key_cannot_break_out_of_the_script(self):
        with patch.object(razorpay_views, 'RAZORPAY_KEY_ID', '</script><b>"\'x'):
            self.assertNotIn('</script><b>', self.page())
