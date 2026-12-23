"""Keep query strings out of runserver's request log.

The checkout page is opened with the customer's name and phone number in its query string.
gunicorn's log format (gunicorn.conf.py) leaves the query out; this does the same for
``manage.py runserver``.
"""

import logging
import re

QUERY_STRING = re.compile(r"\?\S*")


class DropQueryString(logging.Filter):
    def filter(self, record):
        if isinstance(record.args, tuple) and record.args and isinstance(record.args[0], str):
            record.args = (QUERY_STRING.sub("", record.args[0]),) + record.args[1:]
        return True
