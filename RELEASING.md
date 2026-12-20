# Releasing Medusa

We ship a release every one to two weeks, even when it is small. A steady rhythm keeps the project visibly alive, and it gives each change its own short note instead of one big one months later.

## Every release

1. **Pick the version.** The version is in `package.json`. Bump the patch number for fixes and the minor number for new features. See [Versions](#versions) before the first public release.
2. **Write the changelog.** Move everything under `## Unreleased` in [CHANGELOG.md](CHANGELOG.md) into a new section with the version and date. Write each line for someone who uses Medusa, not for someone who reads the diff. Link the pull request and thank outside contributors by their GitHub handle.
3. **Check it.** `node verify.mjs` must pass on `main`, and so must the `verify`, `licences`, `secrets` and `sign-off` checks in CI. If you changed dependencies, run `npm run notices` first.
4. **Tag it.** Commit with the message `Release Medusa X.Y.Z`, then tag it `vX.Y.Z` on `main`.
5. **Publish it.** Run the `release` workflow from the Actions tab. It waits for approval from a required reviewer in the `release` environment, then builds the Windows installer, publishes it to the update feed, and adds `SHA256SUMS`. Once the repository is public, it also adds a build provenance attestation. The full chain is described in [docs/UPDATES.md](docs/UPDATES.md).
6. **Show it.** Paste the changelog section into the GitHub Release notes. Record a 60 to 90 second clip of the main change and attach it or link it.
7. **Say it once.** Post the clip and one line in GitHub Discussions (Announcements) and the Discord announcements channel. Don't repost the same release to Hacker News or Reddit. Save those for big milestones.

## Every month

Write a short update post in Discussions. Cover what shipped, what's next, and a thank-you to everyone who contributed that month, by name. Copy the totals from the metrics sheet (downloads, contributors and median time to first response) so the numbers stay consistent from month to month.

## Versions

Medusa is at 1.2.1. That number was set before the open source launch. The launch plan suggests a 0.x version for the first public release, so that people expect early-stage software and because Console.dev lists only pre-1.0 tools. The maintainers need to choose one of these before the first public tag:

- **Keep 1.x.** Existing installs keep updating normally. Say "early" in the README and release notes instead.
- **Restart at 0.x.** The updater only moves forward, so existing 1.x installs would never see the 0.x releases. This option needs a new app ID or update feed.

Whichever is chosen, never reuse or move a tag that has been published.

## If a release goes wrong

Don't delete the release, because installed copies may already have downloaded it. Publish a fix with the next patch number, and add a line to the broken version's changelog entry that says what was wrong and which version fixes it.
