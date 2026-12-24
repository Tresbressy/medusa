# Releasing Medusa

We ship a release every one to two weeks, even when it is small. A steady rhythm keeps the project visibly alive, and it gives each change its own short note instead of one big one months later.

## Before the first release

Set these up once. A release run stops before it tags anything if the feed isn't public or the token can't write to it.

- **The feed.** `agnsha/medusa-releases` has to be public and hold at least one commit, such as a README. Every installed copy looks there for updates.
- **The token.** Save a classic personal access token with the `repo` scope as the repository secret `RELEASES_TOKEN`. The account behind it needs write access to both `agnsha/medusa-releases` and `Tresbressy/medusa`. A fine-grained token can't be used, because it only reaches repositories of one owner.
- **The release pull request.** Turn on **Settings > Actions > General > Allow GitHub Actions to create and approve pull requests**. Without it release-please fails. Then run the `release-please` workflow once from the Actions tab.
- **The approval.** Add a required reviewer under **Settings > Environments > release**. On GitHub Free, Pro and Team plans this works only on a public repository. While this one is private, starting the `release` workflow publishes with no second question.

## Every release

1. **Find the version.** release-please keeps one pull request open, titled `chore: release Medusa X.Y.Z`. It works the number out from the titles merged since the last release: `fix:` bumps the patch number and `feat:` the minor number. To choose the number yourself, put `Release-As: X.Y.Z` on its own line at the end of any commit message you merge. See [Versions](#versions) before the first public release.
2. **Write the changelog.** In a normal pull request, move everything under `## Unreleased` in [CHANGELOG.md](CHANGELOG.md) into a new section with that version and the date. Write each line for someone who uses Medusa, not for someone who reads the diff. Link the pull request and thank outside contributors by their GitHub handle.
3. **Check it.** `node verify.mjs` must pass on `main`, and so must the `verify`, `licences`, `secrets` and `sign-off` checks in CI. If you changed dependencies, run `npm run notices` first.
4. **Merge the release pull request.** It changes only the version. GitHub doesn't start checks on a pull request that a workflow opened, so close it and reopen it once to run them.
5. **Publish it.** Run the `release` workflow from the Actions tab, on `main`. If the `release` environment has a required reviewer, it waits for their approval. Then it tags the commit `vX.Y.Z`, builds the Windows installer, publishes it to the update feed, and adds `SHA256SUMS`. Once the repository is public, it also adds a build provenance attestation. The full chain is described in [docs/UPDATES.md](docs/UPDATES.md). The run doesn't build the Android app.
6. **Show it.** Paste the changelog section into the GitHub Release notes. Record a 60 to 90 second clip of the main change and attach it or link it.
7. **Say it once.** Post the clip and one line in GitHub Discussions (Announcements) and the Discord announcements channel. Don't repost the same release to Hacker News or Reddit. Save those for big milestones.

## When GitHub isn't starting workflows

A failed payment on the account stops every workflow, so neither release-please nor `release` can run. An owner can publish from a Windows PC instead. It needs Node 22, Rust and [`gh`](https://cli.github.com), signed in to an account that can write to `agnsha/medusa-releases` and `Tresbressy/medusa`. No token has to be made.

```sh
git switch main
git pull
npm run release:pc             # tests everything and builds the installer; publishes nothing
npm run release:pc -- 1.3.0    # the same, then asks you to type the version before it publishes
```

The second command moves everything under "Unreleased" in the changelog to the new version, commits with your sign-off, pushes the tag, publishes the installer and adds `SHA256SUMS`. If publishing fails, run it again within two hours. A release made this way has no build provenance attestation, because only GitHub's machines can make one. Say so in the release notes.

## Repository protections

An admin signed in to `gh` turns these on with one command. `--approver` names who must approve each release.

```sh
node .github/scripts/protect.mjs Tresbressy/medusa --approver <github username>
```

Run it now, and again as soon as the repository is public. It is safe to repeat, and `--dry-run` only prints the calls. On GitHub's free plan, a private repository can't have rules for `main`, private vulnerability reporting, secret scanning or required reviewers, so those lines say `later` until then. Once it's public, green checks before a merge also say `later` until the newest `verify` run on `main` has passed, because a required check that GitHub isn't starting would stop every merge. A line that says `FAILED` is a real problem.

It also lets GitHub Actions open pull requests, which release-please needs for the release pull request.

## Every month

Write a short update post in Discussions. Cover what shipped, what's next, and a thank-you to everyone who contributed that month, by name. Copy the totals from the metrics sheet (downloads, contributors and median time to first response) so the numbers stay consistent from month to month.

## Versions

Medusa is at 1.2.1. That number was set before the open source launch. The launch plan suggests a 0.x version for the first public release, so that people expect early-stage software and because Console.dev lists only pre-1.0 tools. The maintainers need to choose one of these before the first public tag:

- **Keep 1.x.** Existing installs keep updating normally. Say "early" in the README and release notes instead.
- **Restart at 0.x.** The updater only moves forward, so existing 1.x installs would never see the 0.x releases. This option needs a new app ID or update feed.

Whichever is chosen, never reuse or move a tag that has been published.

## If a release goes wrong

If the run fails partway, open that same run and choose **Re-run failed jobs**, within two hours of the first upload. It builds the same commit and replaces the files. After two hours the upload step skips files without failing, so the installer and its checksums could stop matching. In that case, publish the next patch version instead. If nothing was uploaded and the fix needs a new commit, delete the unused tag, merge the fix and start a new run.

Don't delete the release, because installed copies may already have downloaded it. Publish a fix with the next patch number, and add a line to the broken version's changelog entry that says what was wrong and which version fixes it.
