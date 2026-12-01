# TypeScript Worker cutover rehearsal

These systemd units run the existing Temporal TypeScript Worker and its
signed-webhook controller as an independent pair. Installing the units leaves
the existing production routing in place.

## Provision the rehearsal host

- Provision a PostgreSQL-backed Temporal service, a dedicated namespace and
  task queue, and a test repository with its own GitHub App installation.
- Create a dedicated `loom` account and group with UID and GID 1000 to match
  the sandbox bind mount ownership. Verify these IDs are available before
  provisioning the host. The Worker needs access
  to the Docker daemon, which confers host-level privileges. Use a dedicated
  host for the rehearsal. Make the sandbox image and its internal gateway
  network available before starting the Worker.
- Install Node 22.13 or newer at `/usr/bin/node`. In the release's `temporal`
  directory run `npm ci`, `npm test`, then `npm prune --omit=dev`. Deploy
  that directory, including `dist` and runtime dependencies, under
  `/opt/loom/temporal/current`. Keep the release files root-owned.
- Put the configuration described in `temporal/README.md` into
  `/etc/loom/temporal.env`, owned by root with mode 0600. Set
  `LOOM_TEMPORAL_PORT=8788` and use rehearsal-specific absolute data and
  workspace directories writable by `loom`. Give `loom` read access to
  the profile, webhook secret and GitHub App credentials.
- Install the units in `/etc/systemd/system`, run `systemctl daemon-reload`,
  and start both units. Route only the rehearsal repository's signed webhooks
  to the loopback controller. Confirm the intended Worker polls the configured
  queue and a signed test event reaches the intended namespace.

## Drain the TypeScript Worker

Use `systemctl stop loom-temporal-worker` to stop polling while leaving webhook
intake available. The SDK gives in-flight work up to five minutes before
requesting cancellation, then allows another minute before forcing shutdown.
The systemd deadline leaves time for SDK shutdown and connection cleanup.
A forced exit can leave Activities to retry after their Temporal timeout.
Confirm the queue has no poller from this service and check for orphaned
`loom.role=temporal-worker` containers before completing the handoff. Start
the service to resume polling.

## Verify before moving production routing

1. Exercise Issue intake, plan approval, sandbox validation, draft publication,
   revision, and CI correlation on a real test Issue. Confirm duplicate
   deliveries and a restart during approval produce a single draft.
2. Verify console visibility using the Temporal execution database. If sharing
   the SQLite file with the console, provision read access to the database
   and its SQLite sidecar files without granting access to credentials.
   Production must also support Worker creation, pause, and drain, or have an
   explicitly approved replacement for those controls.
3. From the built `temporal` directory, run
   `node dist/legacy-inventory.js /path/to/workflow.sqlite` against the
   legacy database. Keep the JSON private. It inventories every recorded
   Issue and matches CI only to the recorded PR head. Confirm live Issue
   and PR state in GitHub before deciding what to resume. The
   `cutoverAction` field gives the first required check. A running
   execution takes precedence over all other actions. An existing PR
   requires reconciliation to its live head, even if CI already passed.
   Review old plan and publication approvals before any replay. For
   `check-github-before-start`, verify the Issue is open and has no Loom
   plan comments or related PRs. From the built `temporal` directory,
   run `node dist/legacy-start.js /path/to/workflow.sqlite 123` with the
   TypeScript environment loaded. It checks the legacy record, configured
   profile, live Issue, comments, and related PRs. After old intake is
   stopped and execution has drained, add `--enqueue` to record the start
   in the Temporal Controller outbox. Repeated enqueue attempts use the
   same delivery key. Use only with a legacy database for the configured
   GitHub repository.
   During cutover, stop intake and drain old work,
   then reconcile unresolved Issues to their plan versions and any existing PR
   head SHAs. Validate that the reconciliation preserves approvals and does
   not schedule duplicate drafts before enabling the new ingress.
4. Switch one ingress route after the old executor has drained. Check the
   first production Issue through CI. If rollback is needed, stop new intake
   and reconcile TS outbox entries and GitHub writes before resuming the
   Python route. Retain the original database and release during the rollback
   window.

The current TS profile restricts execution to a subset of existing files.
Check production profiles against the adapter before routing them to Temporal.
