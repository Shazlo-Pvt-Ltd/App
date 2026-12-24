# ADR 0011: Persisted queries are a committed allow-list

- Status: accepted (2026-12-07)
- Deciders: product owner, Core
- Related: `docs/05-api-design.md` section 3 ("Persisted queries"), `shazlo-server/shazlo/api/persisted.py`, app ADR 0007 and the app's B8 dependency

## Context

The app talks to Core only through `/graphql`. Anyone who can reach it could send any query the schema allows, including ones the app never sends: expensive combinations, field probing, and text written to find a weakness. The plan was always that production runs only the app's own operations (persisted queries). Core's stub (`shazlo/api/persisted.py` and the `PersistedQuery` model named in `shazlo/api/models.py`) assumed the app's CI would upload its manifest to Core through a secret-guarded endpoint before each release.

Since then two things became clear:
- The app and Core share one repository, and the app's codegen already reads `shazlo-server/schema.graphql`. The manifest (`app-expo/src/infrastructure/graphql/gql/persisted-documents.json`, written by GraphQL codegen's client preset) can be copied into Core in an ordinary pull request.
- An upload endpoint is a public write path guarded by one token: a leaked token lets anyone add any valid operation. Uploaded documents would also never be checked against later schema changes by CI.

## Decision

1. **The allow-list is files committed to Core**, in `shazlo-server/shazlo/api/persisted_documents/`, each a flat JSON object of id to document text (codegen's own format). Core loads them with its URLs. A malformed file, or an id that is not the sha256 of its text, fails `manage.py check`, the tests and CI, and leaves a running server answering every request with an error. There is no table, no upload endpoint and no secret.
2. **Every committed document is checked by CI** against the current schema and production's depth, alias and introspection rules, on every Core change. A schema change that would break a shipped app fails before it is deployed.
3. **The wire format is Apollo Client's**: `extensions.persistedQuery = {"version": 1, "sha256Hash": "sha256:<hex>"}`, with no query text. Top-level `documentId` (the GraphQL-over-HTTP draft's shape) is not read; it can be added later without breaking anything.
4. **Production runs persisted queries only** (`GRAPHQL_PERSISTED_QUERIES_ONLY`, which reads no environment variable; production refuses to start with it off). Query text is refused before it is parsed, with `persisted_query_required`; an unknown or malformed id gets `persisted_query_not_found`. Neither asks Apollo to resend the text. Development and tests still run query text. Staging enforces too, because it runs the production image.
5. **Refusals are ordinary GraphQL errors with HTTP 200**, like every other Core GraphQL error, not the 4xx the GraphQL-over-HTTP draft asks for.
6. **Queries by GET are off** in every mode, and `/graphql` bodies over 64 KiB are refused with `413 payload_too_large` in a GraphQL body. Caddy caps the same path at 1 MiB, looser on purpose, so the refusal clients see is Core's.
7. **The list only grows.** An app version's file is removed only when `minAppVersion` excludes that version and a schema removal forces it, and its forced-update document (`publicConfig`) first moves to a permanent file, so old installs can still learn they must update. (Amended 2026-12-24: the app's document, `MinAppVersion`, is in the permanent `forced-update.json` from the start, and an app test checks that it stays the one the app sends.)

## Consequences

- **Release order.** Every app release that changes any document (a store build, or an EAS Update) needs a Core deploy first: copy the manifest into a new `app-<version>-<label>.json` (label `build<versionCode>` or `update-<git short sha>`, because `X-App-Version` stays the same across updates), merge, deploy Core, wait until it is healthy, then submit the build or publish the update. This is the existing rule that contract changes ship receiver first.
- **Rollbacks.** Halting an app rollout or republishing an earlier update is safe: those documents stay listed. Core is never rolled back past a document release that a live app depends on; revert forward instead.
- **A forgotten copy** shows as `persisted_query_not_found` for that release's new operations. Staging enforces, and the counter `graphql.refused` (by code) is watched after each release. The fix is a document-only Core deploy.
- **One-way.** Once the app sends ids, a Core without B8 answers them with 400.
- Every document that can run in production has been reviewed in git, and lookups are in memory.
- B8 does not protect against hostile variables in a listed operation, against who calls (that is App Check's and sign-in's job, since ids are public), or against routes other than `/graphql`.

## Rejected

- **A table fed by an upload endpoint** (the stub's plan). Releases would not need a Core deploy, and documents would survive a Core rollback, but it adds a public write path behind one token, a migration and a management command, and stored documents would not be checked by CI.
- **A monitor mode** that logs instead of refusing. It could not rescue the most likely failure, a release whose documents never reached Core, because an unknown id has no text to run.
- **Refusing with 422** as the GraphQL-over-HTTP draft asks. Every other Core GraphQL error is a 200, and the app reads one shape for all of them.
