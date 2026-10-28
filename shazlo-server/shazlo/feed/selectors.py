"""Feed reads: a person's taste and the catalog's average embedding."""

from collections.abc import Sequence

from django.db.models import Aggregate
from pgvector.django import VectorField

from shazlo.catalog.models import EMBEDDING_DIMENSIONS, ProductEmbedding
from shazlo.feed.models import UserTasteCluster
from shazlo.feed.taste import Vector
from shazlo.users.models import User

MAIN_CLUSTER = 0


class VectorAvg(Aggregate):
    """AVG over a vector column (pgvector supports it; its Django package has no wrapper)."""

    function = "AVG"
    name = "VectorAvg"
    output_field = VectorField(dimensions=EMBEDDING_DIMENSIONS)


def taste_get(user: User) -> tuple[Vector, int] | None:
    """The person's taste vector and how many swipes shaped it, or None if they have none yet."""
    cluster = UserTasteCluster.objects.filter(user=user, cluster_index=MAIN_CLUSTER).first()
    if cluster is None:
        return None
    return _as_vector(cluster.centroid), cluster.updates_count


def catalog_mean_embedding() -> Vector | None:
    """The average embedding of every product that has one, or None for an empty catalog.

    A scan of the whole table, fine for a few thousand products. Task 3.4 benchmarks it; if
    it shows up, cache it (it barely moves between swipes).
    """
    mean = ProductEmbedding.objects.aggregate(mean=VectorAvg("embedding"))["mean"]
    return None if mean is None else _as_vector(mean)


def _as_vector(values: Sequence[float]) -> Vector:
    return tuple(float(v) for v in values)
