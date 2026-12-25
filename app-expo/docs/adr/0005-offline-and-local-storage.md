# 0005: Offline behaviour and local storage

- Status: accepted (architecture revision 3.4, 2026-11-15); the tier is decided by P0 spike 4
- See: `../architecture.md` sections 7 and 14

## Context

Some local data is needed for correctness: undelivered swipes, and the pointer to a checkout
attempt. Other data is a convenience cache. All per-user data is personal data:
- behaviour (swipes);
- profile (`Me`);
- purchases (cart, orders).

## Decision

- **`expo-sqlite`, one database file per identity**, opened only for the current Firebase uid.
  WAL mode and transactions.
- **`react-native-mmkv`**, one named, unencrypted instance for non-sensitive device preferences
  only (an allow-listed set of keys).
- **`expo-secure-store`** holds only the per-database key.
- **Tier A (target):** the database is encrypted with SQLCipher, and it holds the swipe outbox,
  the checkout pointer and the Apollo snapshot.
- **Tier B (fallback if SQLCipher is unavailable):**
  - the snapshot is disabled;
  - only the swipe outbox and the checkout pointer are kept;
  - they hold no names, contacts, addresses or prices;
  - they are protected by the Android sandbox, file-based encryption and `allowBackup: false`;
  - they are declared in the Play data-safety form.

  Tier B requires explicit acceptance (decision U16).
- **Retention:**
  - The snapshot is deleted at sign-out.
  - A signed-out user's database is deleted after 30 days.
  - Deleted accounts and abandoned guests lose their database and key immediately.
  - Key loss means the database is wiped and the wipe is reported.
- **Offline:** reads show the cached data (Tier A) with an offline banner. Only swipes are queued.
  Money, stock and account writes are blocked while offline, and are never replayed later without
  the person.
- (Not built as of 2026-12-25: the snapshot, so no cached data is shown offline, and the
  30-day deletion of a signed-out user's database. `docs/architecture.md` marks each.)

## Consequences

- Durable state changes are atomic.
- Accounts are isolated by file.
- No false claim that the device holds no personal data.

## Rejected

- Encrypted MMKV for durable state: no transactions or queries.
- A general offline mutation queue: silent orders and stale prices.
- Adding another crypto library for the fallback: it is not needed if Tier B keeps personal
  fields off the device.
