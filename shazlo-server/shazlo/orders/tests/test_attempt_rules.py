"""Pure rules for checkout attempts: rejection reasons, the intent fingerprint, quote comparison."""

from typing import Any

import pytest

from shazlo.orders.attempt_rules import AttemptReason, intent_of, quote_difference, rejection_reason


def quote(**changes: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "lines": [
            {"variant_id": "a", "quantity": 2, "unit_price_paise": 50000},
            {"variant_id": "b", "quantity": 1, "unit_price_paise": 30000},
        ],
        "groups": [
            {
                "vendor_id": "v1",
                "subtotal_paise": 130000,
                "delivery_fee_paise": 4900,
                "total_paise": 134900,
            }
        ],
        "total_paise": 134900,
    }
    return {**base, **changes}


@pytest.mark.parametrize(
    ("code", "reason"),
    [
        ("cart_changed", AttemptReason.CART_CHANGED),
        ("cart_empty", AttemptReason.CART_CHANGED),
        ("not_buyable", AttemptReason.CART_CHANGED),
        ("price_changed", AttemptReason.PRICE_CHANGED),
        ("catalog_updating", AttemptReason.PRICE_CHANGED),
        ("order_too_large", AttemptReason.PRICE_CHANGED),
        ("stock_unavailable", AttemptReason.STOCK_UNAVAILABLE),
        ("not_serviceable", AttemptReason.NOT_SERVICEABLE),
        ("vendor_not_approved", AttemptReason.VENDOR_NOT_APPROVED),
        ("online_payments_disabled", AttemptReason.PAYMENT_UNAVAILABLE),
        ("payment_unavailable", AttemptReason.PAYMENT_UNAVAILABLE),
    ],
)
def test_each_reason_a_confirm_can_fail_for_becomes_a_stored_rejection(
    code: str, reason: AttemptReason
) -> None:
    assert rejection_reason(code) is reason


@pytest.mark.parametrize("code", ["not_found", "validation_error", "application_error", ""])
def test_an_unexpected_error_is_not_a_rejection(code: str) -> None:
    assert rejection_reason(code) is None


def test_the_same_request_has_the_same_fingerprint() -> None:
    assert intent_of("addr", "cod", "ring the bell") == intent_of("addr", "cod", "ring the bell")
    assert len(intent_of("addr", "cod", "")) == 64


@pytest.mark.parametrize(
    "other",
    [("addr-2", "cod", "note"), ("addr", "online", "note"), ("addr", "cod", "note 2")],
)
def test_any_change_to_what_was_asked_changes_the_fingerprint(other: tuple[str, str, str]) -> None:
    assert intent_of("addr", "cod", "note") != intent_of(*other)


def test_fields_cannot_run_into_each_other() -> None:
    assert intent_of("a", "b", "c") != intent_of("a", "bc", "")


def test_the_same_quote_has_no_difference_whatever_the_line_order() -> None:
    live = quote(lines=list(reversed(quote()["lines"])))
    assert quote_difference(quote(), live) is None


@pytest.mark.parametrize(
    "lines",
    [
        [{"variant_id": "a", "quantity": 3, "unit_price_paise": 50000}],
        [
            {"variant_id": "a", "quantity": 2, "unit_price_paise": 50000},
            {"variant_id": "b", "quantity": 2, "unit_price_paise": 30000},
        ],
        [
            {"variant_id": "a", "quantity": 2, "unit_price_paise": 50000},
            {"variant_id": "b", "quantity": 1, "unit_price_paise": 30000},
            {"variant_id": "c", "quantity": 1, "unit_price_paise": 10000},
        ],
    ],
)
def test_a_different_line_or_quantity_is_a_changed_cart(lines: list[dict[str, Any]]) -> None:
    assert quote_difference(quote(), quote(lines=lines)) is AttemptReason.CART_CHANGED


def test_a_changed_cart_is_reported_before_a_changed_price() -> None:
    lines = [{"variant_id": "a", "quantity": 5, "unit_price_paise": 1}]
    assert quote_difference(quote(), quote(lines=lines)) is AttemptReason.CART_CHANGED


def test_a_different_unit_price_is_a_price_change() -> None:
    lines = [
        {"variant_id": "a", "quantity": 2, "unit_price_paise": 49900},
        {"variant_id": "b", "quantity": 1, "unit_price_paise": 30000},
    ]
    assert quote_difference(quote(), quote(lines=lines)) is AttemptReason.PRICE_CHANGED


@pytest.mark.parametrize("field", ["subtotal_paise", "delivery_fee_paise", "total_paise"])
def test_a_different_vendor_figure_is_a_price_change(field: str) -> None:
    group = {**quote()["groups"][0], field: 1}
    assert quote_difference(quote(), quote(groups=[group])) is AttemptReason.PRICE_CHANGED


def test_a_different_grand_total_is_a_price_change() -> None:
    assert quote_difference(quote(), quote(total_paise=1)) is AttemptReason.PRICE_CHANGED
