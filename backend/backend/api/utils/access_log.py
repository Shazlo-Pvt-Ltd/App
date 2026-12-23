"""gunicorn's access log, without the query string and without percent-decoding the path.

The default %(U)s is the decoded path, where %0A has become a new line, so any caller could
add lines of their own to the log. Set in gunicorn.conf.py.
"""

from gunicorn.glogging import Logger


class PathAsSentLogger(Logger):
    def atoms(self, resp, req, environ, request_time):
        atoms = super().atoms(resp, req, environ, request_time)
        atoms["U"] = environ.get("RAW_URI", "").split("?", 1)[0]
        return atoms
