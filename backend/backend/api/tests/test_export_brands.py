"""manage.py export_brands: the brands for the vendor-admin team, without secrets."""

import csv
import io
import json
import os
import stat
import tempfile

from django.core.management import CommandError, call_command
from django.test import TestCase

from api.management.commands.export_brands import FIELDS
from api.models.brand_model import Brand
from api.tests.helpers import make_item

SECRETS = {
    'password': 'pbkdf2-or-plain-hunter2',
    'bank_account_number': '50100012345678',
    'ifsc_code': 'HDFC0001234',
    'upi_id': 'kalki@okhdfc',
}


def make_brand(email='kalki@example.com', **extra):
    return Brand.objects.create(**{
        'poc_name': 'Asha Patel', 'email': email, 'phone': '+919812345678',
        'brand_name': 'Kalki Studio', 'address': 'CG Road,\nAhmedabad "West"',
        **SECRETS, **extra,
    })


class ExportBrandsTests(TestCase):
    def run_export(self, *args):
        out = io.StringIO()
        call_command('export_brands', *args, stdout=out, stderr=io.StringIO())
        return out.getvalue()

    def test_json_holds_what_the_vendor_service_needs(self):
        brand = make_brand()
        make_item('Kurta', brand_id=brand)
        make_item('Saree', brand_id=brand)
        make_item('Not theirs')
        [row] = json.loads(self.run_export())
        self.assertEqual(row['brand_id'], str(brand.brand_id))
        self.assertEqual(row['brand_name'], 'Kalki Studio')
        self.assertEqual(row['poc_name'], 'Asha Patel')
        self.assertEqual(row['email'], 'kalki@example.com')
        self.assertEqual(row['phone'], '+919812345678')
        self.assertEqual(row['address'], 'CG Road,\nAhmedabad "West"')
        self.assertEqual(row['items'], 2)
        self.assertTrue(row['created_at'].startswith(str(brand.created_at.year)))

    def test_no_password_or_bank_field_in_either_format(self):
        make_brand()
        for kind in ('json', 'csv'):
            text = self.run_export('--format', kind)
            self.assertIn('Kalki Studio', text)
            for name, value in SECRETS.items():
                self.assertNotIn(name, text)
                self.assertNotIn(value, text)

    def test_a_field_added_to_the_model_later_is_not_exported_by_itself(self):
        """The fields are a list of what may go out, so a new one stays in until someone adds it."""
        decided = {*FIELDS, *SECRETS}
        names = {field.name for field in Brand._meta.concrete_fields}
        self.assertEqual(names - decided, set(), 'decide whether the vendor service may have it')

    def test_csv_reads_back_the_same(self):
        make_brand()
        make_brand('b@example.com', brand_name='बांधनी, "Bandhani"', address=None)
        rows = list(csv.DictReader(io.StringIO(self.run_export('--format', 'csv'), newline='')))
        self.assertEqual([r['brand_name'] for r in rows], ['Kalki Studio', 'बांधनी, "Bandhani"'])
        self.assertEqual(rows[0]['address'], 'CG Road,\nAhmedabad "West"')
        self.assertEqual(rows[0]['phone'], '+919812345678')
        self.assertEqual(rows[1]['address'], '')

    def test_a_brand_name_cannot_be_a_spreadsheet_formula(self):
        """Anyone could sign up as a brand, and the file will be opened in a spreadsheet."""
        for i, name in enumerate(('=HYPERLINK("http://evil")', '@SUM(1)', '+cmd|x', '-1+1', '\t=1')):
            make_brand(f'{i}@example.com', brand_name=name, address='=1+1')
        for row in csv.DictReader(io.StringIO(self.run_export('--format', 'csv'), newline='')):
            self.assertTrue(row['brand_name'].startswith("'"), row['brand_name'])
            self.assertEqual(row['address'], "'=1+1")
            self.assertEqual(row['phone'], '+919812345678')

    def test_no_brands(self):
        self.assertEqual(json.loads(self.run_export()), [])
        self.assertIn('brand_id', self.run_export('--format', 'csv'))

    def test_to_a_file_only_its_owner_can_read(self):
        make_brand()
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, 'brands.json')
            self.assertEqual(self.run_export('--output', path), '')
            self.assertEqual(stat.S_IMODE(os.stat(path).st_mode), 0o600)
            with open(path, encoding='utf-8') as file:
                self.assertEqual(len(json.load(file)), 1)
            with self.assertRaises(CommandError):  # never over an earlier one
                self.run_export('--output', path)
