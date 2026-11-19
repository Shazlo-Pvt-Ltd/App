"""What each stored ``Action.like_status`` value means.

The column has always held whatever the caller sent: swipes store the JSON
booleans as "True"/"False", adding to the bag stores "2" and saving to a closet
stores "1.5". The recommendation weights are keyed by readable names, so every
reader must go through :func:`action_type` instead of using the raw value.
"""

LIKE = "True"
DISLIKE = "False"
SAVE_TO_CLOSET = "1.5"
ADD_TO_BAG = "2"
UNLIKE = "unlike"
PURCHASE = "purchase"

_ACTION_TYPE_BY_STATUS = {
    "true": "swipe_right",
    "false": "dislike",
    "1.5": "save",
    "2": "add_to_cart",
    UNLIKE: "unlike",
    PURCHASE: "purchase",
}


def action_type(like_status):
    """Map a stored ``like_status`` to the name the weights use.

    Unknown values come back unchanged (lower-cased), so a new action type only
    needs a weight to start counting.
    """
    key = str(like_status).strip().lower()
    return _ACTION_TYPE_BY_STATUS.get(key, key)
