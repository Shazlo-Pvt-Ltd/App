from config.env import env

# Orders and payments. Every figure here has a default that is safe to launch with.

# Online payment (Razorpay) is built but off until the business account is approved. While it
# is off, orderPlace refuses the ONLINE method and the Razorpay webhook is ignored.
ONLINE_PAYMENTS_ENABLED = env.bool("ONLINE_PAYMENTS_ENABLED", default=False)

# Charged once per order (a cart with two vendors is two deliveries). Whole paise.
ORDER_DELIVERY_FEE_PAISE = env.int("ORDER_DELIVERY_FEE_PAISE", default=0)

# A vendor must confirm a new order: a reminder goes out after this long, and the order is
# cancelled after the second time.
ORDER_CONFIRM_REMINDER_HOURS = env.int("ORDER_CONFIRM_REMINDER_HOURS", default=12)
ORDER_AUTO_CANCEL_HOURS = env.int("ORDER_AUTO_CANCEL_HOURS", default=48)

# An online order that is still unpaid after this long is cancelled and its stock released.
ONLINE_PAYMENT_TIMEOUT_MINUTES = env.int("ONLINE_PAYMENT_TIMEOUT_MINUTES", default=15)
