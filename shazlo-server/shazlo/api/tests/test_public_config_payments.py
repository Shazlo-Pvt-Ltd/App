"""publicConfig tells the app which payment methods the review screen may offer (B1)."""

from typing import Any

from conftest import GraphQL

QUERY = "{ publicConfig { paymentMethods onlinePaymentsEnabled } }"


def test_without_online_payment_only_cash_and_upi_on_delivery_are_offered(
    graphql: GraphQL, settings: Any
) -> None:
    settings.ONLINE_PAYMENTS_ENABLED = False
    assert graphql(QUERY)["data"]["publicConfig"] == {
        "paymentMethods": ["COD", "UPI_ON_DELIVERY"],
        "onlinePaymentsEnabled": False,
    }


def test_online_payment_is_offered_when_it_works(graphql: GraphQL, razorpay: Any) -> None:
    assert graphql(QUERY)["data"]["publicConfig"] == {
        "paymentMethods": ["COD", "UPI_ON_DELIVERY", "ONLINE"],
        "onlinePaymentsEnabled": True,
    }


def test_online_payment_switched_on_without_its_keys_is_not_offered(
    graphql: GraphQL, razorpay: Any, settings: Any
) -> None:
    """Checkout refuses it then (payment_unavailable), so the app must not offer it."""
    settings.RAZORPAY_KEY_SECRET = ""
    assert graphql(QUERY)["data"]["publicConfig"] == {
        "paymentMethods": ["COD", "UPI_ON_DELIVERY"],
        "onlinePaymentsEnabled": False,
    }


def test_the_payment_methods_need_no_sign_in(graphql: GraphQL) -> None:
    response = graphql(QUERY)
    assert "errors" not in response
