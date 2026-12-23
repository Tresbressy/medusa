# How Medusa updates itself, and what protects it

Audit of the desktop updater, 20 December 2026 (electron-builder 26.18.0, electron-updater 6.8.11).

## What happens today

- The installed app checks the public `Tresbressy/medusa-releases` feed at start and every 4 hours (`src/update.ts`). It downloads only when you choose to.
- electron-updater installs a download only if it matches the `sha512` in the release's `latest.yml`.
- No token is stored in the app. `build.publish` in package.json has no token, which matters because the generated `app-update.yml` is readable by anyone who has the app. The feed is public, so the app needs no sign-in.
- The `release` workflow builds the installer in CI, publishes it with the `RELEASES_TOKEN` secret, then runs the real updater against the new release (`updates.yml`).

## The gap

The `sha512` comes from the same release as the installer. Anyone who can publish a release to `Tresbressy/medusa-releases` can ship an update that every installed copy accepts. Today that means anyone holding `RELEASES_TOKEN` or write access to that repository. Two protections that would close this are not active yet:

1. **Code-signature check.** electron-updater checks the installer's Authenticode signature against `publisherName` when the app is signed. Medusa's builds are unsigned (`signExecutable: false`), so this check doesn't run.
2. **Signed update manifests.** Newer electron-builder (v27) signs `latest.yml` with an Ed25519 key at publish time, and electron-updater refuses manifests that don't verify against the public key built into the app. This repository's versions predate that.

## Done in this change

- The release workflow now runs in a `release` environment. Add yourself under **Settings > Environments > release > Required reviewers** so nothing publishes without your click. On GitHub Free, Pro and Team plans, required reviewers work only on public repositories.
- Each feed release gets a `SHA256SUMS` file, and once the repository is public, a build provenance attestation users can check with `gh attestation verify Medusa-Setup-<version>.exe --repo Tresbressy/medusa`.

## Next steps, in order

1. Narrow `RELEASES_TOKEN`. The two release repositories have different owners, and a fine-grained token reaches only one owner's repositories, so today it has to be a classic token with the `repo` scope, which reaches everything its account can. Give it a short expiry and keep write access to `medusa-releases` to the maintainers. Moving the feed under the `Tresbressy` organization would allow one fine-grained token with only "Contents: write", but installed copies look for the feed at its current address.
2. Upgrade to electron-builder 27 and electron-updater 7, generate the manifest signing key, keep its private half as a CI secret, and test an update from the current version to the upgraded one before switching.
3. When SignPath signing is approved, set `win.signExecutable` back on and `win.publisherName` to the certificate's subject, keeping `verifyUpdateCodeSignature` at its default of `true`.

Reference: [electron-builder security notes](https://www.electron.build/docs/features/security).
