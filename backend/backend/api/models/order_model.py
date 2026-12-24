from django.db import models
import uuid

from .brand_model import Brand
from .items_model import Item


class Order(models.Model):
    """New columns keep a database default (db_default) or allow NULL, so the
    previous release, still running while the migration applies, can insert
    orders without knowing about them."""

    PAYMENT_COD = 'cod'
    PAYMENT_RAZORPAY = 'razorpay'
    STATUS_PLACED = 'placed'

    order_id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    # Short reference shown to the customer and in the brand's email.
    order_number = models.CharField(max_length=32, unique=True, null=True, blank=True)

    # User info
    user_id = models.UUIDField()
    user_name = models.CharField(max_length=255)
    phone = models.CharField(max_length=20, blank=True, default='', db_default='')

    # Items (ManyToMany)

    items = models.ManyToManyField(Item, related_name='orders')
    # Snapshot of what was ordered: [{item_id, title, store, price, size,
    # quantity, image_url, link}]. Prices and titles can change later.
    lines = models.JSONField(default=list, null=True, blank=True)

    # One order per store, so one email per brand.
    store = models.CharField(max_length=255, blank=True, default='', db_default='')
    brand = models.ForeignKey(Brand, null=True, blank=True, on_delete=models.SET_NULL, related_name='orders')

    # Empty for orders from before this column existed (they were Razorpay
    # checkouts, not cash on delivery).
    payment_method = models.CharField(max_length=20, blank=True, default='', db_default='')
    status = models.CharField(max_length=20, default=STATUS_PLACED, db_default=STATUS_PLACED)

    # Where the order email went, and when it was accepted by the mail server.
    # brand_notified_at stays empty when sending failed; resend with
    # `manage.py send_order_emails`.
    notified_email = models.CharField(max_length=254, blank=True, default='', db_default='')
    brand_notified_at = models.DateTimeField(null=True, blank=True)

    # Address snapshot (copied at time of order)
    address_line = models.TextField()
    city = models.CharField(max_length=100)
    state = models.CharField(max_length=100)
    pincode = models.CharField(max_length=10)
    landmark = models.CharField(max_length=255, null=True, blank=True)

    # Pricing
    total_amount = models.DecimalField(max_digits=10, decimal_places=2)

    # Timestamps
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"Order {self.order_number or self.order_id} by {self.user_name}"
