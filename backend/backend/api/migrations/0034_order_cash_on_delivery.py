import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    """Cash-on-delivery orders that are emailed to the brand.

    Every new column is nullable or keeps a database default (db_default), so:
    - existing rows need no backfill and the table is not rewritten;
    - the previous release, still serving while this runs, can keep inserting
      orders without these columns (a plain `default` is dropped from the
      database after AddField, which would make those inserts fail).
    """

    dependencies = [
        ('api', '0033_item_price_value'),
    ]

    operations = [
        migrations.AddField(
            model_name='order',
            name='order_number',
            field=models.CharField(blank=True, max_length=32, null=True, unique=True),
        ),
        migrations.AddField(
            model_name='order',
            name='phone',
            field=models.CharField(blank=True, db_default='', default='', max_length=20),
        ),
        migrations.AddField(
            model_name='order',
            name='lines',
            field=models.JSONField(blank=True, default=list, null=True),
        ),
        migrations.AddField(
            model_name='order',
            name='store',
            field=models.CharField(blank=True, db_default='', default='', max_length=255),
        ),
        migrations.AddField(
            model_name='order',
            name='brand',
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name='orders',
                to='api.brand',
            ),
        ),
        migrations.AddField(
            model_name='order',
            name='payment_method',
            field=models.CharField(blank=True, db_default='', default='', max_length=20),
        ),
        migrations.AddField(
            model_name='order',
            name='status',
            field=models.CharField(db_default='placed', default='placed', max_length=20),
        ),
        migrations.AddField(
            model_name='order',
            name='notified_email',
            field=models.CharField(blank=True, db_default='', default='', max_length=254),
        ),
        migrations.AddField(
            model_name='order',
            name='brand_notified_at',
            field=models.DateTimeField(blank=True, null=True),
        ),
    ]
