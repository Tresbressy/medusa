# What is open source, and what may be paid later

Medusa is MIT licensed, and so is everything in this repository. This page sets out where the line between free and paid will sit if the maintainers ever offer paid services. It's written down now so that the line can't move quietly later. The promises behind it are in [COMMITMENTS.md](../COMMITMENTS.md).

## Always open source, in this repository

- The desktop app: planning, workers, review, merge, history, schedules and the benchmark.
- Every agent adapter (Claude Code, Codex, Cursor, Antigravity, and any added later).
- The phone app and the phone link.
- Voice typing.
- The team workspace as it works today: a shared folder that your team syncs however it likes, with the `medusa-team` service checking signed messages.
- Anything needed to build, sign, update or self-host the above.

## What could be paid, as a separate service

Only work that costs money to run for other people, or that larger teams need and a single developer doesn't:

- A hosted team relay and sync, so a team doesn't have to share a folder.
- Single sign-on and SCIM user provisioning.
- Audit logs, roles and permissions, and spending caps across a team.
- Cost analytics across a team's agent accounts.
- Support with a guaranteed response time.

## Rules for the boundary

1. **Paid code never lives in this repository.** Paid features run on a separate service with its own repository. This repository has no `ee/` folder and no proprietary files. SignPath, which signs open source Windows releases for free, requires this.
2. **The app never checks a licence key.** The open source app connects to a paid service through a public, documented API, the same way it connects to anything else. Anyone may write and host their own service against that API.
3. **Nothing moves from open to paid.** If a feature is in the open source app today, it stays free. A hosted version of something may be paid, but the self-hosted way keeps working.
4. **Paid is called paid.** Paid services are described as commercial and are never called open source.
5. **The app works fully without an account.** No feature in the app asks you to sign in to a Medusa service.

## In the code today

`src/plan.ts` sets limits for a "Free beta" plan: up to 4 parallel workers (new runs use 3), 25 team members and 40 open team tasks. Its comment says paid plans would be added there. That would break rules 1 and 2. Before the first public release, the maintainers should either turn these into plain technical limits with no plan name, or remove the plan code.
