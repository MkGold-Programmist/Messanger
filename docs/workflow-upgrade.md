# Workflow upgrade

Implemented: poll deadlines (nullable database field, server rejects late votes), meeting-time and decision presets, aggregate CSV export with formula escaping, retry context for messages and quick media, scheduled draft retention on API rejection, account-scoped offline queue, keyboard focus containment for shared dialogs.

Existing calendar-from-message, task and reminder actions are retained. Legacy unscoped offline queue is not automatically submitted because its owner cannot be verified; migration requires an explicit recovery flow. Existing queued messages in the new account scope remain local plaintext; storage policy and multi-tab concurrency require additional review. In-flight requests cannot be recalled by logout.

Not complete: full application security review, measured performance/virtualization, cross-browser accessibility testing, durable scheduled-send idempotency across publication, and full visual QA. Poll expiry is computed at read/vote time; there is no background notification for closure. Run frontend tests/lint/build and backend pytest, then test database migration on a backup before deployment.
