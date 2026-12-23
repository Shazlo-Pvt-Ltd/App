import re
from decimal import Decimal, InvalidOperation

# The first number in a display price: "₹1,299", "RS. 5,900.00", "1299 INR".
# Stripping every non-digit instead turned "RS. 5,900.00" into ".5900.00".
_FIRST_NUMBER = re.compile(r'\d[\d,]*(?:\.\d+)?')


def parse_price(text):
    match = _FIRST_NUMBER.search(str(text or ''))
    if not match:
        return None
    try:
        return Decimal(match.group(0).replace(',', '')).quantize(Decimal('0.01'))
    except InvalidOperation:
        return None


def item_unit_price(item):
    """The item's price as a Decimal, or None when it has none."""
    if item.price_value is not None:
        return Decimal(str(item.price_value)).quantize(Decimal('0.01'))
    return parse_price(item.price)
