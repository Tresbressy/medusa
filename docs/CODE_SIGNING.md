# Code signing policy

> **Status:** draft, prepared for the SignPath Foundation application. Windows builds are not signed yet. Once SignPath approves the project, replace this note with the attribution line below and link this page as "Code signing policy" from the README and the download page.
>
> Attribution to add after approval: "Free code signing provided by [SignPath.io](https://signpath.io), certificate by [SignPath Foundation](https://signpath.org)."

## What we sign

Only the Windows installer and executables built by this repository's `release` workflow from this repository's source. We never sign files built on a personal computer, and we never sign third-party binaries under our certificate.

## How a release is signed

1. A maintainer starts the `release` workflow on GitHub Actions. Builds come only from CI, from a tagged commit on `main`.
2. The workflow runs in the protected `release` environment, so an approver must approve it before anything is built for publishing.
3. The signing request goes to SignPath, where an approver approves it again by hand. **Every release needs manual approval.**
4. The signed installer, `SHA256SUMS` and a build provenance attestation are published to the release feed.

## Team roles

Every member uses multi-factor authentication on GitHub and SignPath.

| Role | What they may do | Members |
| --- | --- | --- |
| Authors | Commit to the repository. Changes from anyone else need review first. | @agnsha, @advikrohella9-bit, @ojassrivastava2009-creator |
| Reviewers | Review every pull request from people who aren't authors before it merges. | @agnsha, @advikrohella9-bit, @ojassrivastava2009-creator |
| Approvers | Approve each release and each signing request. | @agnsha |

## Privacy

Medusa sends no telemetry. Every network connection it makes, and the services of the agent CLIs it launches, are described in the [privacy policy](../PRIVACY.md).
