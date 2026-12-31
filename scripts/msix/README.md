# Medusa MSIX

From the repository root run `npm run package:msix` on Windows with the C++ build tools and a current Windows SDK available. This builds the unsigned `release/Medusa-<version>-x64.msix`. Set `MEDUSA_MAKEAPPX` to an absolute path to MakeAppx if the script cannot locate the SDK. For a signed test or Store build, set `MEDUSA_MSIX_PUBLISHER` to the subject of the intended signing certificate and sign through the established release process. The default publisher is `CN=Medusa Development` for local packaging.

## Sideload checks (#5)

1. In a clean Windows test profile, install the signed MSIX and launch Medusa from Start. Check the Agents page and run a small task with an installed CLI after logging in natively.
2. In a separate Windows test profile, seed an older Medusa or Nexus install with a test project and sign in to the native CLIs. Install and launch MSIX. Check the same project and saved profiles, refresh Agents and run a small task with each available provider. Include Grok Build once installed.
3. Close and relaunch. Verify the workspace opens again, the CLI sessions still work, and Windows identifies the application as Medusa. Confirm the older installer and its update feed remain usable in their own test.
