# Medusa Phone Remote on trusted Wi-Fi marked Public

21 December 2026 · Codex · Desktop 1.2.1 and Android 0.3.0 · Design review

## Executive summary

Windows can stay on Public. Medusa currently rejects connections on that profile before HTTP authentication. Removing just that check would extend the existing plaintext protocol to more networks. Support a user-approved home or office network only after authenticating both endpoints and encrypting pairing and all subsequent traffic. Preserve the existing phone controls and PC approval prompts. No changes to app behavior or firewall policy were made.

## Scope and assumptions

The requested scope is a trusted home or office LAN, including when Windows labels it Public. No cafés, guest Wi-Fi, direct internet access or cloud relay. The owner has both devices during pairing and wants full existing phone capabilities. Other LAN devices and network infrastructure may be compromised. Office administrators can prohibit peer traffic.

Scope covers src/remote.ts, src/main.ts, src/remote-settings.tsx, mobile/src/api.rs, mobile/src/lib.rs, mobile/Cargo.toml and their local trust boundaries. CI, release signing, website, billing, Sentry and Android debugging are outside this protocol. The review covers design and existing automated tests, not a penetration test or proof of exhaustive coverage.

Open questions before shipping include which Windows network identifier remains stable across reconnects, which enterprise policies permit inbound traffic, and whether existing devices must pair again. Require fresh pairing where endpoint identity cannot be proven.

## System model

### Primary components

Electron main runs a local HTTP server and dispatches actions. Desktop Settings controls pairing and revocation. The Android Rust client reads QR codes, deep links or manual details and requests state, diffs and actions.

### Data flows and trust boundaries

- Windows → desktop. PowerShell returns network profiles as JSON. The app caches profile names and maps them to interface addresses. No user-selected trust grant exists today.
- Desktop display → phone. QR and manual codes bootstrap trust. Android validates the target and code format and disables redirects. A local IP does not establish desktop identity.
- Phone → desktop. HTTP pairing issues a per-device token. Codes expire after five minutes and lock after five misses. State and actions require credentials. There is no transport confidentiality or integrity.
- Desktop → phone. HTTP returns state, event streams and bounded diffs. Android persists the connection in app storage. Desktop records device token hashes and uses Electron safeStorage for its manual credential.
- Remote → engine. Selected repository and operation checks constrain actions. Merges and new schedules require PC confirmation. Attachments, audio and held connections have limits.

#### Diagram

```mermaid
flowchart LR
  Windows -->|Profiles| Desktop
  Desktop -->|Pairing| Phone
  Phone -->|HTTP| Remote
  Remote -->|State| Phone
  Remote -->|Actions| Engine
  Engine -->|Changes| Workspace
```

## Assets and security objectives

| Asset | Why it matters | Security objective (C/I/A) |
|---|---|---|
| Pairing material and credentials | Establish phone authority | C/I |
| Prompts, files, audio, diffs and workspace status | May contain private work | C/I |
| Repository, schedules, team decisions and agent spend | Actions can change work or consume resources | I/A |
| Desktop and phone availability | Keep local work usable | A |

## Attacker model

### Capabilities

Consider another reachable LAN device, a compromised access point, a person who sees a pairing screen, a stolen unlocked phone and an authorized phone acting outside its owner's intent.

### Non-capabilities

Sharing Wi-Fi alone does not guarantee traffic visibility or authenticated access. Assume no administrator control of either endpoint, no arbitrary internet reachability and no defeat of correctly implemented TLS. Network administrators may still block connectivity.

## Entry points and attack surfaces

| Surface | How reached | Trust boundary | Notes | Evidence (repo path / symbol) |
|---|---|---|---|---|
| TCP 47821 | IPv4 listener on all interfaces | LAN to desktop | Peer address and Public profile gates | src/remote.ts · reaches, Remote.start |
| Pairing | GET /pair, POST /api/pair, QR, deep link | Display and LAN to phone | Short code, bounded request, new device credential | src/remote.ts · issuePair, consumePair · mobile/src/api.rs · parse_link |
| State and code | /api/state, /api/events, /api/diff | Desktop to paired device | Bearer auth, events also accept query token | src/remote.ts · authorized, maxHeld, diffLimit |
| Control and media | /api/action, /api/hear | Phone to engine | Action and audio limits, selected PC confirmations | src/remote.ts · actionLimit, hearBytes · src/main.ts · phone |
| Local storage and settings | Saved connection, manual token, revocation | Device owner to app | Device tokens last 30 days | mobile/src/lib.rs · Saved · src/main.ts · remoteSaved · src/remote.ts · deviceLife |

## Top abuse paths

1. An observer on the network path reads unencrypted state, credentials or work content, exposing private information.
2. A misleading pairing destination receives user trust, leading to disclosure or false desktop state.
3. A copied credential or lost paired phone retains access until revocation or expiry, permitting unwanted work.
4. A PC changes networks while remote access is enabled. A broad exception exposes the service outside the approved LAN.
5. A reachable client consumes pairing attempts or connection capacity, interrupting legitimate use.
6. A legitimate paired phone sends unintended or repeated commands, affecting workspace state or costs.

## Threat model table

| Threat ID | Threat source | Prerequisites | Threat action | Impact | Impacted assets | Existing controls (evidence) | Gaps | Recommended mitigations | Detection ideas | Likelihood | Impact severity | Priority |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| TM-001 | On-path observer | Network visibility | Read or alter traffic | Disclosure or unauthorized control | Data, credentials | Bearer checks in Remote.authorized | HTTP in mobile/src/lib.rs and api.rs | Authenticated TLS on every route, no HTTP fallback | Record transport failures without secrets | Medium on shared offices | High, reusable authority | high |
| TM-002 | False peer or exposed pairing code | Misleading link or visible code | Pair wrong endpoint | Unauthorized device or false status | Pairing trust | parse_link and issuePair restrict inputs and lifetime | No verified server identity | Bind QR to desktop identity, require PC confirmation and authenticated manual pairing | Show device and confirmation history | Medium, human approval needed | High, persistent control | high |
| TM-003 | Lost phone or credential reader | Device or log access | Reuse valid credentials | Persistent access | Tokens and workspace | Device hashes, expiry, revoke in remote.ts | Saved token, shared manual credential, events query token | Keystore-backed storage, per-device credentials, header-only auth, revoke old sessions | Device last use and revocation status | Medium over device lifetime | High, remote actions | high |
| TM-004 | Untrusted LAN peer | Network change or overly broad rule | Reach unintended listener | Wider exposure | Desktop service | reaches and refreshNetworks in remote.ts | All-interface bind, cached profiles, lookup failures retain prior state | Bind selected interface, expire grant on change, close sockets, fail closed on unknown status | Show approved adapter and network changes | Medium for laptops | High, exposure on other LANs | high |
| TM-005 | Reachable clients | Access to listener | Exhaust request capacity or lock pairing | Temporary outage | Availability | maxHeld, actionLimit, pairing miss cap | Limits do not guarantee fair use | Connection budgets, timeouts and rate limits per peer and device | Count rejected requests and lockouts | Medium on busy networks | Medium, service disruption | medium |
| TM-006 | Paired phone | Valid access | Trigger unintended work or repeat commands | Cost or code changes | Engine, team actions | src/main.ts · phone, confirmAtPC | Full controls carry authority | Preserve PC prompts, enforce budgets, deduplicate state-changing operations | Local action history by device without payloads | Medium, mistakes possible | High, costly changes | high |

## Criticality calibration

- Critical would include unauthenticated desktop execution or unrestricted internet control. Neither was established.
- High includes credential exposure, private code disclosure or unauthorized agent actions.
- Medium includes pairing disruption or connection exhaustion.
- Low includes stale address hints or a misleading retry message without disclosure.

## Focus paths for security review

| Path | Why it matters | Related Threat IDs |
|---|---|---|
| src/remote.ts and src/remote-settings.tsx | Network grant, interface binding, identity and revocation | TM-001 through TM-005 |
| mobile/src/api.rs, mobile/src/lib.rs, mobile/Cargo.toml | Encrypted transport, QR validation, credential storage | TM-001 through TM-003 |
| src/main.ts | Workspace authority and approvals | TM-003, TM-006 |
| tests/private-network.test.ts, tests/phone-devices.test.ts, tests/remote.test.ts, tests/regressions-remote.test.ts | Existing behavior and future regression coverage | TM-001 through TM-006 |

### Decision and release checks

Keep Public blocked by default. Offer **Allow Phone Remote on this network** only with explicit desktop approval, a verified encrypted connection and a narrowly scoped firewall policy where permitted. Use established TLS libraries and a QR-bound desktop identity. For manual pairing, use a vetted authenticated process or disable it on Public until supported. Never trust SSID, local IP range or network name alone. Do not enable discovery, file sharing or broad inbound access. Protect Private connections with the same transport.

All 27 existing tests across the four suites passed on 21 December 2026. They verify the current policy only. Before enabling the new option test approved and unapproved Public networks, Private networks, identity mismatch, stale grants, network changes, VPNs, profile lookup failure, locked or revoked phones and older clients. Verify full permitted actions and existing PC prompts. Verify firewall denial and guest isolation produce useful explanations. Never weaken managed network policies.

References: [Microsoft network profiles](https://support.microsoft.com/en-us/windows/experience/connectivity-networking/essential-network-settings-and-tasks-in-windows) and [Android cleartext guidance](https://developer.android.com/privacy-and-security/risks/cleartext-communications).
