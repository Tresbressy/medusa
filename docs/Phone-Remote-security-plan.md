# Medusa Phone Remote security implementation plan

21 December 2026 · Codex · Before implementation · Windows desktop 1.2.1 and Android 0.3.0

## Decision

Keep Windows on Public. The desktop owner explicitly approves one trusted home or office network for this session. Pair a phone over authenticated TLS and keep all current phone actions, including the existing PC confirmations. Do not enable access everywhere, publish a cloud relay, open router ports, change Windows discovery or weaken the firewall. A guest network that blocks clients from communicating still cannot support direct pairing.

The user confirmed coordination with both owners and accepted re-pairing. This plan supersedes the old instruction to switch Windows to Private. The website, payments and distribution signing are outside this change. See the [threat assessment](Medusa-threat-model.md) for evidence and assumptions. This document describes planned behavior, not verification results.

## Why the current phone fails

The desktop listens on TCP 47821. The previous local check reached the service on loopback, while the Wi-Fi endpoint reset the connection. Windows categorized the adapter as Public. The connection guard in src/remote.ts rejects that profile before it checks the pairing code. This is separate from the Windows Firewall and from the Wi-Fi password. Simply dropping that guard would expose the current HTTP pairing, tokens, prompts, changes and audio to interception.

## Designs considered

| Approach | Decision | Reason |
|---|---|---|
| Mark Windows Private | Avoid | Changes policy for applications beyond Medusa and leaves HTTP in place. |
| Allow all local addresses | Reject | Private IP ranges are common on untrusted networks. |
| Trust a Wi-Fi name or desktop IP | Reject | Neither proves which desktop is answering. |
| Cloud relay or VPN | Defer | Adds infrastructure, operational cost and a different trust boundary. |
| Explicit network grant, local TLS and device approval | Implement | Keeps the local model and verifies the desktop independently of network labels. |

## Controls by risk

| Risk | Implementation | Failure behavior and acceptance test |
|---|---|---|
| TM-001. Traffic disclosure or modification | Use Node HTTPS and Rust TLS for pairing, state, streaming, diffs, actions, attachments and voice. Restrict trust to the desktop identity carried in the invitation. Disable proxying, redirects and cleartext fallback. | Wrong desktop identity, changed address, expired certificate, HTTP and redirects must fail without disclosing a credential. |
| TM-002. Fake desktop or stolen invite | Scan the QR shown by the trusted desktop, or transfer the full invitation through a trusted channel. The six-character code alone cannot authenticate the PC. Require a separate approval on that PC before issuing a device credential. Bind approval to the pending request, address, challenge and expiry. | Reject malformed or old invites, wrong codes, duplicate redemption, expiry, denial and approval after cancellation. Compare the requesting phone's address before accepting. |
| TM-003. Credential loss | Use separate random phone credentials with server-side hashes, 30-day expiry and revocation. Store desktop private key material under Windows profile encryption. Protect saved phone credentials with Android Keystore. Retire shared token entry and URL credentials. | Reject legacy credentials. Forget revoked sessions including held streams. Do not log secrets. If protected storage fails, require fresh pairing instead of saving plaintext. |
| TM-004. Unintended network exposure | Keep the listener off until approval. Identify the Windows profile, adapter, local IPv4 address and prefix. Bind one address, limit peers to its subnet and periodically revalidate. Never rely on a network name as proof of identity. | Stop on profile or address change, expiry of a fresh check, unavailable status or shutdown. Close sessions and invalidate pending requests. Require approval on restart. Check Public and Private profiles, multiple adapters and failed lookups. |
| TM-005. Abuse of resources | Retain five-minute, single-use pairing and five wrong-attempt limit. Bound sockets, requests, concurrent approvals, body sizes and long-lived reads. Rate-limit requests and pairing attempts. | Reject excess load without starting work. Preserve healthy phone reconnects and return actionable errors. |
| TM-006. Unintended work | Preserve the current operation allowlist, repository boundaries, team checks and PC confirmation for merges and new schedules. Avoid duplicate state-changing requests. | Reject replayed request identifiers, stale approvals and revoked devices. No additional agent permissions or budget overrides. |

## What users will see

1. Open **Settings → Phone remote**. Select the active adapter and check its address and Windows profile. On Public, confirm this is a trusted home or office network. No permission survives a desktop restart.
2. Create a one-use secure invitation. Scan it inside Medusa or paste it privately. Treat a copied invitation like a short-lived password. Do not send it through chat or a public channel.
3. Check the phone's request on the PC. Decline unexpected requests. Once approved, the phone connects with the same controls as before. New networks require another network decision. A changed desktop identity requires a new pairing.
4. Sign out a single phone or turn off Phone Remote to disconnect. If pairing fails, distinguish a blocked network, expired invitation, identity mismatch, denied approval and connection timeout. Avoid telling users to disable the firewall.

## Rollout and verification

| Phase | Work | Gate |
|---|---|---|
| 1. Transport | Desktop identity and HTTPS, phone trust and storage, disable old credentials | No production LAN path permits HTTP or an unauthenticated desktop. |
| 2. Network | Session grant, single adapter, local subnet, invalidation and limits | Unknown profiles stay off. No OS profile or firewall changes. |
| 3. Experience | Both settings screens, secure QR, manual alternative, device approval and errors | Users can pair, reject and revoke. Switching methods clears stale input errors. |
| 4. Verification | Automated tests, real Electron and Android builds, temporary profile and Galaxy M30s when reachable | Check both authorized reads and denied access. No real repository modifications, billed jobs, merges or production publishing during tests. |

Existing phones must update alongside the desktop. Do not ship one half with a plaintext compatibility mode. Roll back by turning Phone Remote off and deploying matched client and desktop builds. Never automatically restore previously issued HTTP credentials.

## Operational limits

Network checks take time, so record the polling window. A person controlling an unlocked authorized phone still has its authority. Endpoint compromise, mistaken approval, radio interference and enterprise isolation are outside TLS protection. Network administrators still control inbound access. A physical test on one Wi-Fi network cannot establish compatibility with every router. Keep release verification distinct from source and test-build verification.

## References

The design follows [Microsoft's network profile guidance](https://support.microsoft.com/en-us/windows/experience/connectivity-networking/essential-network-settings-and-tasks-in-windows), [Android cleartext guidance](https://developer.android.com/privacy-and-security/risks/cleartext-communications), [Android Keystore](https://developer.android.com/privacy-and-security/keystore) and [ureq's explicit trust roots](https://docs.rs/ureq/latest/ureq/tls/enum.RootCerts.html).
