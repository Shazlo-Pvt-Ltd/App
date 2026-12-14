"""publicConfig: what the app may show before anyone is signed in.

It lives in the api layer because it reads both auth (the sign-in methods Core accepts) and orders
(the payment methods checkout accepts), and auth sits below orders.
"""

import strawberry
from django.conf import settings

from shazlo.auth.graphql import SignInMethod, sign_in_methods_accepted
from shazlo.orders.checkout import payment_methods_accepted
from shazlo.orders.order_graphql import PaymentMethodType
from shazlo.orders.states import PaymentMethod


@strawberry.type
class PublicConfig:
    sign_in_methods: list[SignInMethod]
    # The versions completeSignUp accepts; the app shows these texts and sends them back.
    terms_version: str
    privacy_version: str
    # Older apps must update before continuing.
    min_app_version: str
    # The website share links open. Products come with their own `shareUrl`; a closet invite
    # link is this followed by /c/ and the token closetInvite returns.
    web_base_url: str
    # The methods checkout accepts right now, so the review screen offers no other.
    payment_methods: list[PaymentMethodType]
    # Online payment works now: switched on and Razorpay configured. False when it is switched on
    # but a key is missing, since checkout then refuses it (payment_unavailable).
    online_payments_enabled: bool


@strawberry.type
class PublicConfigQuery:
    @strawberry.field
    def public_config(self) -> PublicConfig:
        payment_methods = payment_methods_accepted()
        return PublicConfig(
            sign_in_methods=sign_in_methods_accepted(),
            terms_version=settings.LEGAL_TERMS_VERSION,
            privacy_version=settings.LEGAL_PRIVACY_VERSION,
            min_app_version=settings.MIN_APP_VERSION,
            web_base_url=settings.PUBLIC_WEB_BASE_URL,
            payment_methods=[PaymentMethodType(method.value) for method in payment_methods],
            online_payments_enabled=PaymentMethod.ONLINE in payment_methods,
        )
