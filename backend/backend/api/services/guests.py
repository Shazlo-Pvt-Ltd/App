"""Guest ("shadow") users and moving their data into an account at sign-in.

A guest is created on first launch (`auth/shadow`) and swipes, likes, bags and
builds closets under its own user_id. Signing up upgrades that same row, so
nothing moves. Signing in to an EXISTING account used to leave the guest's
data behind; :func:`merge_guest_into` moves it across.
"""
import logging

from django.db import transaction

from ..models.action_model import Action
from ..models.address_model import Address
from ..models.cart_model import Cart
from ..models.order_model import Order
from ..models.user_model import User
from .ids import parse_uuid

logger = logging.getLogger(__name__)

SHADOW_NAME_PREFIX = "shadow_user_"


def is_guest(user):
    """True for a user that never signed up, the only kind that may be claimed or merged.

    Requests are not authenticated yet, so anyone who knows a user_id can send it. A registered
    account must never be overwritten or merged by signup, login or Google login (AUTH-FINDINGS.md
    A1 and A2). A guest has no email, phone number or Google id, and still has the generated name
    (or none). The name matters because /auth/complete-google-profile (A4, still open) can clear
    the phone number of a phone-only account. is_shadow is not used: signup used to leave it True
    on real accounts.
    """
    if user.email or user.phone_number or user.google_id:
        return False
    return not user.name or user.name.startswith(SHADOW_NAME_PREFIX)


def _merge_bag(guest_items, account_items):
    merged = [dict(entry) for entry in account_items]
    by_id = {entry.get('item_id'): entry for entry in merged}
    for entry in guest_items:
        item_id = entry.get('item_id')
        if item_id in by_id:
            target = by_id[item_id]
            target['quantity'] = max(target.get('quantity', 1), entry.get('quantity', 1))
            if not target.get('size') and entry.get('size'):
                target['size'] = entry['size']
        else:
            copy = dict(entry)
            merged.append(copy)
            by_id[item_id] = copy
    return merged


def merge_guest_into(guest_user_id, account):
    """Move a guest's swipes, likes, bag, closets, addresses and orders to ``account``.

    Returns True when something was merged. Does nothing (returns False) when
    the id is missing or malformed, is the account itself, or belongs to a
    real account: one account's data must never move into another.
    """
    guest_id = parse_uuid(guest_user_id)
    if guest_id is None or guest_id == account.user_id:
        return False

    with transaction.atomic():
        guest = User.objects.select_for_update().filter(user_id=guest_id).first()
        if guest is None or not is_guest(guest):
            return False
        # NO KEY: an order being placed for this account holds its bag and still has to insert
        # rows that refer to it. A full row lock here deadlocked with that.
        account = User.objects.select_for_update(no_key=True).get(user_id=account.user_id)

        Action.objects.filter(user=guest).update(user=account)
        Address.objects.filter(user=guest).update(user=account)
        Order.objects.filter(user_id=guest.user_id).update(user_id=account.user_id)

        guest_cart = Cart.objects.filter(user=guest).first()
        if guest_cart and guest_cart.items:
            account_cart, _ = Cart.objects.get_or_create(user=account)
            account_cart.items = _merge_bag(guest_cart.items, account_cart.items)
            account_cart.save()

        for closet in guest.closets.all():
            closet.users.add(account)
            closet.users.remove(guest)

        seen = list(account.seen_items or [])
        already = set(seen)
        seen.extend(item_id for item_id in (guest.seen_items or []) if item_id not in already)

        account.seen_items = seen
        account.rewards = (account.rewards or 0) + (guest.rewards or 0)
        account.total_swipes = (account.total_swipes or 0) + (guest.total_swipes or 0)
        account.total_likes = (account.total_likes or 0) + (guest.total_likes or 0)
        if not account.preference_vector and guest.preference_vector:
            account.preference_vector = guest.preference_vector
        if guest.fcm_token:
            # The device that was the guest is now signed in as the account.
            account.fcm_token = guest.fcm_token
        account.save(update_fields=[
            'seen_items', 'rewards', 'total_swipes', 'total_likes', 'preference_vector', 'fcm_token',
        ])

        guest.delete()

    logger.info("Merged guest %s into account %s", guest_id, account.user_id)
    return True
