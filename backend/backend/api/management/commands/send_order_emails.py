from django.core.management.base import BaseCommand

from api.models.order_model import Order
from api.services.order_email import send_order_email


class Command(BaseCommand):
    help = "Send the brand email for cash-on-delivery orders whose email never went out."

    def add_arguments(self, parser):
        parser.add_argument('--dry-run', action='store_true', help="List the orders without sending.")

    def handle(self, *args, dry_run=False, **options):
        pending = Order.objects.filter(
            payment_method=Order.PAYMENT_COD, brand_notified_at__isnull=True
        ).select_related('brand').order_by('created_at')

        sent = failed = 0
        for order in pending:
            if dry_run:
                self.stdout.write(f"{order.order_number} {order.store} {order.created_at:%Y-%m-%d %H:%M}")
                continue
            if send_order_email(order):
                sent += 1
                self.stdout.write(f"sent {order.order_number} to {order.notified_email}")
            else:
                failed += 1
                self.stderr.write(f"not sent {order.order_number}")

        if not dry_run:
            self.stdout.write(f"{sent} sent, {failed} not sent")
