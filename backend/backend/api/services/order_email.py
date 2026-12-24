"""The email a brand gets for a cash-on-delivery order."""
import logging
from zoneinfo import ZoneInfo

from django.conf import settings
from django.core.mail import EmailMessage
from django.utils import timezone

logger = logging.getLogger(__name__)

INDIA = ZoneInfo("Asia/Kolkata")
# Backends that accept a message without sending it: the order stays "not notified".
NOT_SENDING_BACKENDS = {
    'django.core.mail.backends.console.EmailBackend',
    'django.core.mail.backends.dummy.EmailBackend',
}


def recipient_for(order):
    """Return (email, is_fallback) for an order's store.

    Only two sources are trusted: the brand linked to the items, then the
    STORE_ORDER_EMAILS setting. Everything else goes to Shazlo's own inbox.
    Never match a signed-up brand by name: seller signup is open, so anyone
    could register "Zara" and receive Zara customers' addresses and phones.
    """
    if order.brand_id and order.brand and order.brand.email:
        return order.brand.email, False
    mapped = settings.STORE_ORDER_EMAILS.get((order.store or '').strip().lower())
    if mapped:
        return mapped, False
    return settings.ORDERS_FALLBACK_EMAIL, True


def rupees(amount):
    amount = float(amount)
    if amount.is_integer():
        return f"₹{int(amount):,}"
    return f"₹{amount:,.2f}"


def one_line(value):
    """Customer text on one line, so that it cannot add lines of its own to the email."""
    return ' '.join(str(value or '').split())


def build_message(order):
    to_email, is_fallback = recipient_for(order)
    placed = timezone.localtime(order.created_at, INDIA).strftime('%d %b %Y, %I:%M %p IST')
    address_parts = [order.address_line, order.landmark, order.city, order.state, order.pincode]
    address = ', '.join(filter(None, map(one_line, address_parts)))

    lines = []
    for number, line in enumerate(order.lines or [], start=1):
        lines.append(
            f"  {number}. {line.get('title')}: size {line.get('size')} x {line.get('quantity', 1)}, "
            f"{rupees(line.get('unit_price', 0))} each"
        )
        if line.get('link'):
            lines.append(f"     {line['link']}")

    intro = []
    if is_fallback:
        intro = [
            f"NO ORDER EMAIL IS ON FILE FOR {order.store.upper()}.",
            "Forward this order to the brand, or add their email to STORE_ORDER_EMAILS.",
            "",
        ]

    body = "\n".join(intro + [
        f"Hello {order.store},",
        "",
        "A Shazlo customer has placed an order with you. They will pay cash on delivery.",
        "",
        f"Order: {order.order_number}",
        f"Placed: {placed}",
        "",
        "Customer",
        f"  Name: {one_line(order.user_name)}",
        f"  Phone: {one_line(order.phone)}",
        f"  Address: {address}",
        "",
        "Items",
        *lines,
        "",
        f"Collect on delivery: {rupees(order.total_amount)}",
        "",
        "Please call the customer to confirm the order, the size and the delivery date.",
        "Reply to this email if anything is wrong with the order.",
        "",
        "Shazlo",
    ])

    subject = f"New Shazlo order {order.order_number}: {rupees(order.total_amount)}, cash on delivery"
    if is_fallback:
        subject = f"[Forward to {order.store}] {subject}"

    bcc = [settings.ORDERS_BCC_EMAIL] if settings.ORDERS_BCC_EMAIL else []
    return EmailMessage(
        subject=subject,
        body=body,
        from_email=settings.DEFAULT_FROM_EMAIL,
        to=[to_email],
        bcc=bcc,
        reply_to=[settings.ORDERS_FALLBACK_EMAIL],
    ), to_email


def send_order_email(order):
    """Send one order's email. Returns True once the mail server accepted it.

    Never raises: the order is already saved, and an unsent email is retried
    by `manage.py send_order_emails`.
    """
    try:
        message, to_email = build_message(order)
        message.send(fail_silently=False)
    except Exception:
        logger.exception("Order email for %s failed", order.order_number)
        return False

    if settings.EMAIL_BACKEND in NOT_SENDING_BACKENDS:
        logger.warning(
            "EMAIL_HOST is not set: the email for order %s was not sent", order.order_number
        )
        return False

    notified_at = timezone.now()
    type(order).objects.filter(pk=order.pk).update(notified_email=to_email, brand_notified_at=notified_at)
    order.notified_email = to_email
    order.brand_notified_at = notified_at
    return True
