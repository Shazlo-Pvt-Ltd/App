"""Online training of the ranking model from a request, which must not fail the request."""

import logging

from model.recommendation_model import update_model

from .request_input import is_vector

logger = logging.getLogger(__name__)

# Length of every user and product embedding; the model takes one of each.
VECTOR_SIZE = 512
# Embeddings are small numbers. One huge input would move the shared model's weights for good.
TRAINING_LIMIT = 100


def train_model(user_vector, item_vector, label):
    """Train on one interaction, or skip it when either vector is missing or malformed.

    Accounts created by Google sign-in have no preference vector until one is calculated.
    """
    for vector in (user_vector, item_vector):
        if not (is_vector(vector, TRAINING_LIMIT) and len(vector) == VECTOR_SIZE):
            return
    try:
        update_model(user_vector, item_vector, label)
    except Exception:
        logger.exception("Model update failed")
