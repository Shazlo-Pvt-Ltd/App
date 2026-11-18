"""The embedding sweep's mark for a job that is queued or retrying.

Adding a nullable column only changes the table's description, but it needs the table's strongest
lock for that moment. If a long transaction holds the catalog, waiting for the lock would queue
every catalog query behind this one, so the wait is capped: the deploy's migrate fails instead,
and can be run again.
"""

from django.db import migrations, models

LOCK_TIMEOUT = "SET LOCAL lock_timeout = '5s'"


class Migration(migrations.Migration):
    dependencies = [
        ("catalog", "0004_catalogitem_embedding_failed_at"),
    ]

    operations = [
        # Before the change, both ways round (operations are undone in reverse order).
        migrations.RunSQL(LOCK_TIMEOUT, migrations.RunSQL.noop),
        migrations.AddField(
            model_name="catalogitem",
            name="embedding_queued_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.RunSQL(migrations.RunSQL.noop, LOCK_TIMEOUT),
    ]
