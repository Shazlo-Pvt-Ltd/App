"""No tables of its own: signing in is handled by Firebase, and who a person is lives in
shazlo.users (the `users` table, keyed by `external_auth_id`). Auth state that must be fast
lives in Redis (see session.py)."""
