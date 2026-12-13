"""Public REST for the closet landing page: no login, a valid invite token only."""

from django.http import HttpRequest
from ninja import Router, Schema
from ninja.errors import HttpError

from shazlo.closets.graphql import CLOSET_PREVIEW_PER_IP
from shazlo.closets.selectors import closet_preview
from shazlo.core.rate_limit import client_ip, hit

public_router = Router(tags=["public"])


class ClosetInvitePreview(Schema):
    closet_name: str
    item_count: int
    previews: list[str]  # up to four image urls


@public_router.get("/closet-invites/{token}", response=ClosetInvitePreview, auth=None)
def closet_invite_preview(request: HttpRequest, token: str) -> ClosetInvitePreview:
    """What a shared closet link shows before the app is installed. A revoked, expired,
    used-up or unknown token all look the same: 404."""
    hit(CLOSET_PREVIEW_PER_IP, client_ip(request))
    preview = closet_preview(token)
    if preview is None:
        raise HttpError(404, "not_found")
    return ClosetInvitePreview(
        closet_name=preview.name, item_count=preview.item_count, previews=preview.image_urls
    )
