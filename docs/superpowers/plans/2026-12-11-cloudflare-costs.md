# Cloudflare Cost Optimization Implementation Plan

**Goal:** Stop unnecessary idle container wakes while preserving active Android maintenance and business data.
**Architecture:** Keep the one-minute Cron, preflight maintenance against the private database, run idle reporting every 15 minutes, cache snapshots only in the Durable Object instance and invalidate after commits. Keep the existing container image, authentication, permissions and database revision protocol.
**Spec:** User request in this chat: modify configuration and optimize usage.

## Constraints and verification
- No business record deletion, database migration, credentials or permission changes.
- Android active devices, outstanding tasks/deliveries and unresolved alerts retain minute maintenance.
- Idle reporting may lag up to 15 minutes; scheduled 08:00/12:00/23:00 boundaries remain aligned.
- A failed preflight must fail visibly, rather than assuming there is no work.
- Snapshot cache must invalidate on successful commit, retain state on conflict and preserve revision checks.

## Tasks
- [ ] Add private maintenance status and snapshot cache; test active/inactive/revoked devices, pending tasks, alerts, retries, commits and conflicts.
- [ ] Add configured idle interval and Worker preflight; test interval boundaries and failed preflights.
- [ ] Run database, authentication and Android regressions, dry-run Worker deployment and retain old version/image for rollback.
- [ ] Deploy Worker with existing image, verify public authentication boundary, Cron behavior and container sleep.

Execution: implement directly in this session, as requested by the user.
