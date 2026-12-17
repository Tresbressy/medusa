# Medusa desktop contribution handoff

This contribution adds local reference files to desktop runs and plan previews to the navigation sidebar. The [code map](../CODE_MAP.md) covers the rest of the app. Follow the Windows development setup in the [README](../README.md#development) to reproduce the changes.

## Composer attachments

In Chat or Tasks, open **+ → Add file**. The native picker accepts regular files of any format, with up to five files per draft. Tiles show the original filename, a short preview when the opening bytes decode as plain UTF-8 text, and a remove button. Other formats show a file icon. A written objective is required. The **Confirm run** dialog lists the files that will be shared with run agents. Closing confirmation returns to the draft. Starting a new draft clears its files, while starting a run saves its files for resume.

| Entry point | Responsibility |
| --- | --- |
| [ui.tsx](../src/ui.tsx), [shell.tsx](../src/shell.tsx), [shell.css](../src/shell.css) | `App` owns the draft, file picker IPC, and start payload. `Composer` renders the tiles and import status. |
| [dialogs.tsx](../src/dialogs.tsx) | `RunForm` shows the attached filenames at confirmation. |
| [main.ts](../src/main.ts), [attachment-files.ts](../src/attachment-files.ts), [attachments.ts](../src/attachments.ts) | Electron main opens the picker and validates staged IDs. `AttachmentFiles` copies bytes, builds previews, and manages snapshots. |
| [store.ts](../src/store.ts), [engine.ts](../src/engine.ts) | `saveAttachedRun` writes the run and its attachment manifest together. `Engine.execute` resolves the references before planning or resuming. |

Snapshots preserve the selected bytes under the desktop profile’s `attachment-files` directory (`.local/desktop-profile/attachment-files` in development). The copy uses bounded chunks. Available disk space limits the import, and a failed batch cleans up its partial snapshots. Renderer IPC carries draft IDs, names, and short previews. New SQLite `run_attachments` entries store IDs and names. Startup cleanup reclaims unreferenced snapshots and retains those linked to saved runs. Resume also understands older inline-text records and snapshots saved without filename extensions. If a saved snapshot is missing, the run reports which file it could not find.

The planner and implementation workers receive a JSON list of absolute snapshot paths and instructions to treat the contents as untrusted reference data. Attachments remain outside repository worktrees. The new records keep file bytes out of prompts and keep `Run.goal` as the written objective shown in history, phone snapshots, and notifications. The desktop confirmation flow is the attachment entry point. Phone starts still accept an objective string, and the ChatGPT handoff copies the written objective. Team assessment continues through its own request flow.

## Sidebar plan previews

**Your plan · Free beta** sits immediately above **Settings**. It opens a keyboard-accessible menu with Free ($0/month), Pro ($9/month), Max ($19/month), and Team ($49/month). Each offer opens a detail dialog. Max labels its proposed features. **Upgrade plan** appears in the three paid previews and opens the Medusa website in the system browser. [Medusa website](https://usemedusa.pages.dev/)

[plan.ts](../src/plan.ts) owns the live entitlement via `currentPlan()` and the offer copy via `planOffers`. The live Free beta includes four parallel workers and the existing team workspace allowance. Choosing an offer opens a preview and leaves the entitlement on Free beta. [shell.tsx](../src/shell.tsx) renders the sidebar button, [ui.tsx](../src/ui.tsx) connects it to the shared [Menu](../src/menu.tsx), and [dialogs.tsx](../src/dialogs.tsx) renders `PlanDetails`. [main.ts](../src/main.ts) handles the fixed upgrade URL.

## Verification and continuation

### Desktop integration review

The desktop update includes the newer navigation, shared transitions, composer, plan controls, and the renderer, engine, and build files they need. It carries the existing desktop updater dependency and uses the desktop branch's 1.1.1 version. Android source, website source, and CI workflows stay on the main branch's existing versions.

The attachment and upgrade checks use fixture selections, stub agents, and a captured browser URL. Real model access to attachment snapshots still depends on the native CLI's filesystem permissions. A source update does not publish an installer.

Run these commands from the repository root in PowerShell after completing the development setup.

```powershell
npm test -- --maxWorkers=2 --testTimeout=30000
npm run build
npm run smoke
```

- [Attachment tests](../tests/attachments.test.ts) cover Unicode previews, exact binary copies, legacy snapshot paths, cancellation, and picker rollback. The [engine test](../tests/engine.test.ts) uses a stub provider to check that planner and worker prompts point to the same original bytes after reopening and resuming a run.
- The [Electron smoke script](../smoke.mjs) checks the composer, confirmation, sidebar position, plan dialogs, keyboard focus, and narrow layout. It replaces the native file dialog with fixture selections and intercepts the external browser call so it can check the URL. Review the contribution’s verification record for command outcomes.
- Run the native flow with the development profile and a disposable Git repository. Open **Add file**, select a mix of text, binary, and extensionless files, and confirm that a sixth file is rejected. Check cancel and removal, then start a small run. Change the originals after picking. Pause or interrupt the run, quit the development app, reopen, and resume to verify that the saved references still work.
- Live provider access to the profile paths is unverified. For each supported provider, check that the planner and a worker can actually read a snapshot under their normal CLI permission mode, including a binary format their tools can interpret. If access fails, capture the provider, CLI version, stage, and error before changing the adapter. Keep the current provider permissions and local reference contract in view when diagnosing it.
