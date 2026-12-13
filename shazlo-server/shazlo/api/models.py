"""IdempotencyKey. Persisted queries are committed files, not rows (shazlo/api/persisted.py)."""

from django.db import models


class IdempotencyKey(models.Model):
    """A command from the vendor-admin service that was carried out, so that sending it again
    (a timeout, a retry) gets the same answer instead of a second effect.

    A command that changes money or stock carries an `Idempotency-Key`. The first request with a
    key claims it and does the work in one transaction; a repeat finds the stored answer. Only
    successful answers are stored: a refused command leaves no trace, so a retry after the
    problem is fixed can succeed. Rows are deleted after a week (api.tasks).
    """

    scope = models.CharField(max_length=200)  # the route and the id it acts on (idempotency.py)
    key = models.CharField(max_length=100)
    request_hash = models.CharField(max_length=64)  # who asked and what: same key, same request
    status_code = models.PositiveSmallIntegerField()
    response = models.JSONField()
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["scope", "key"], name="idempotency_key_unique_per_scope"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.scope} {self.key}"
