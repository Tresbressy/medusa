# Security policy

## Reporting a vulnerability

Please **do not** open a public issue for a security problem.

Report it privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**. Include what you found, how to reproduce it, and which version you tested.

We aim to acknowledge a report within 3 days and to share a plan or a fix within 14 days. We'll credit you in the release notes unless you ask us not to.

## Supported versions

Only the latest release gets security fixes. Medusa updates itself, so please check you're on the newest version before reporting.

## Scope

Things we especially want to hear about:

- The phone link: pairing, tokens, and anything reachable on the local network.
- The team workspace: signed messages, encryption of shared files, and the shared-folder format.
- Auto-update: anything that could make Medusa install a file we didn't publish.
- Ways an agent run could escape its worktree or act without the approval the user chose.

The agent CLIs Medusa launches (Claude Code, Codex, Cursor and others) are separate products. Report problems in those tools to their makers.
