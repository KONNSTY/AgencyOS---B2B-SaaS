# AgencyOS release QA — 2026-12-24 WIB

Baseline main 0f49aa26467f91b42b2320d15f58a03c1a7165fc, integrated draft fixes #2 and #3 in an isolated branch. No main merge, live deployment, real credentials, customer data, real payment, email, or migration.

## Verification

- Frozen npm install and current audit (all dependencies, including build tooling): 0 known advisories; prior audit on the integrated draft was 4 high / 23 moderate. Firebase Admin 14.7.0 modular entry points, removed unused server-side Firebase client, updated compatible transitive versions. Browser Firebase compat app/auth pinned to 13.5.1; unused client Firestore/storage scripts removed. SDK 14 requires Node 22+; see https://firebase.google.com/support/release-notes/admin/node.
- PDF bundle generated from locked package source rather than old prebuilt CDN bundles. Local Chromium with synthetic auth and API: create invoice, full reload, reopen, two real PDF downloads, switch account; same generated document count, two export records, no JS exceptions.
- Ten HTTP/unit regressions (synthetic accounts, mock Firestore): all six Free types, quota preservation, storage failure, Pro unlimited, auth, markup, webhook safety, synthetic signed Stripe product scoping and idempotence. No genuine Stripe call.
- Independently tested Firestore 1.22.0 emulator using its official SHA-256: real concurrent transactions, owner isolation, repeated export, private export inclusion; synthetic Auth only.
- New CI repeats frozen install, JS syntax, locked PDF build, tests, browser flow, real emulator, full audit and production image build. CI must verify this exact commit before release.

## Remaining release gates

- Previously generated Free documents never stored cannot be reconstructed; their usage counters are not reset silently. New Free generation stores the original document in a private per-UID, per-type subcollection atomically.
- Shared Firebase project: validate isolated staging routing, real Firebase sign-in and shared identity/deletion policy, actual data retention/export, and scope of product access before deploying. Do not deploy isolated draft rules to the shared project. User-initiated account deletion requires coordinated review when another product is associated.
- Check real browser OAuth, actual Stripe sandbox checkout and signed asynchronous lifecycle events before any production release; no payment was initiated. Separate real billing/checkout configuration and real email delivery are not verified.
- No claim of zero undiscovered vulnerabilities or full market release; earlier PR #1 contains broader changes not wholesale merged here.
