"""Write the brands for the vendor-admin team, who take them over from this backend.

    python manage.py export_brands --output brands.json
    python manage.py export_brands --format csv --output brands.csv

Passwords and bank details never go out: owners set a new password by invite and enter their bank
details again. The file holds names, phone numbers and addresses, so send it accordingly and delete
it once it is imported. To export from a copy of the database, set DB_NAME, DB_HOST... to the copy.
"""

import csv
import json
import os
import re

from django.core.management.base import BaseCommand, CommandError
from django.db.models import Count

from api.models.brand_model import Brand

# What may go out. A field that is not here stays in.
FIELDS = (
    'brand_id', 'brand_name', 'poc_name', 'email', 'phone', 'address',
    'store_logo_url', 'store_banner_url', 'created_at', 'updated_at',
)
_FORMULA = re.compile(r"^\s*[=+\-@]")
_PHONE = re.compile(r"^\+?[0-9 ()-]+$")


def _cell(value):
    """A cell that a spreadsheet shows and does not run. Brands signed up by themselves."""
    text = '' if value is None else str(value)
    return f"'{text}" if _FORMULA.match(text) and not _PHONE.match(text) else text


class Command(BaseCommand):
    help = "Export the brands as JSON or CSV, without passwords and bank details."

    def add_arguments(self, parser):
        parser.add_argument('--format', choices=('json', 'csv'), default='json')
        parser.add_argument('--output', metavar='FILE', help="a new file, instead of the screen")

    def handle(self, *args, **options):
        brands = Brand.objects.annotate(items=Count('item')).order_by('created_at', 'brand_id')
        rows = [
            {name: value.isoformat() if hasattr(value, 'isoformat') else value and str(value)
             for name, value in brand.items() if name != 'items'} | {'items': brand['items']}
            for brand in brands.values(*FIELDS, 'items')
        ]
        if not options['output']:
            self._write(self.stdout, options['format'], rows)
            return
        try:
            handle = os.open(options['output'], os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except OSError as error:
            raise CommandError(f"{options['output']}: {error.strerror}") from error
        with os.fdopen(handle, 'w', encoding='utf-8', newline='') as file:
            self._write(file, options['format'], rows)
        self.stderr.write(f"{len(rows)} brands in {options['output']}")

    def _write(self, file, kind, rows):
        if kind == 'json':
            file.write(json.dumps(rows, ensure_ascii=False, indent=2) + '\n')
            return
        writer = csv.writer(file, lineterminator='\r\n')
        writer.writerow([*FIELDS, 'items'])
        writer.writerows([_cell(value) for value in row.values()] for row in rows)
