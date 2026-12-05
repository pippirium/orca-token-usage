# Token Usage

Local-first token usage dashboard for [Orca](https://orca.dev), powered by [Tokscale](https://github.com/junhoyeo/tokscale) CLI reports. Unofficial and independent: not affiliated with or endorsed by Tokscale or Orca.

## Features

- **Lifetime, unlimited history**: daily token usage is collected locally and kept indefinitely, so totals survive agent log rotation and deletion (best effort; see Known limitations).
- **Activity heatmap**: GitHub-style calendar heatmap with streaks, maximums and per-day detail, rendered with native Orca theme tones.
- **Breakdowns**: provider → family → model tree, per-agent, per-workspace attribution, input/output/cache/reasoning token buckets.
- **Cost estimates**: exact-decimal USD/JPY conversion with explicit unknown/partial states when prices or FX rates are unavailable.
- **Status bar item**: today / week / month / all-time / cost at a glance.
- **Local-first privacy**: collection runs Tokscale in offline mode. No telemetry, no analytics, no external transmission of usage, conversations or code. See [PRIVACY.md](PRIVACY.md).
- **Backup**: automatic daily snapshots plus manual export/preview/restore with checksum validation.
- **English and Japanese** UI.

## Requirements

- Orca `>= 1.4.248` (macOS, Windows or Linux — see Known limitations for verification status)
- Tokscale CLI `4.23.1`: installed into a plugin-managed directory after your explicit approval, or point the plugin at an existing compatible CLI in Settings. The plugin never updates a user-managed CLI.

## Install

```sh
orca plugin install pippirium/orca-token-usage
```

The plugin runs as a `trusted-worker` and Orca will ask you to approve its capabilities (own storage, own settings, workspace read, notifications) on install. Collection does not start until you explicitly enable it in the panel.

## Known limitations

Host API constraints (verified against Orca 1.4.281):

- The components panel API exposes theme tones rather than arbitrary colors, so heatmap intensity is approximated with theme tones and text levels instead of exact GitHub greens; exact totals are always shown in the table.
- Orca has no public API for a worker to focus a sidebar panel, so the status bar item shows guidance instead of jumping to the panel.
- The status bar supports a single item; free reordering of multiple metrics is not possible.

Verification status (this is a pre-release beta):

- Developed and smoke-tested on macOS arm64 only. Windows and Linux install/update/uninstall are **not yet verified**.
- Price and FX fetching is implemented behind a boundary but not yet network-measured; costs may display as unknown/partial.
- OS-level notifications are not yet verified on real machines.
- Usage on remote (SSH) hosts is never attributed to local workspaces; remote workspace semantics are unverified.
- Plugin-managed CLI update/rollback is not yet proven on real machines.
- Reconciliation after agent log deletion or timezone changes is conservative and may mark affected days as unknown or conflicted rather than guessing.

## Development

```sh
pnpm install
pnpm verify
```

`pnpm verify` runs the TypeScript typecheck, Orca plugin tests, manifest validation and the components render check. It does not perform real CLI installs, real Orca UI approval or network observation. Source layout: `src/worker` (collection, scheduling, notifications), `src/adapters/tokscale` (CLI boundary), `src/domain` (normalization, reconcile, statistics), `src/storage` (versioned generations, backup), `src/panel.tsx` (components panel UI), with contract fixtures in `fixtures/` and plugin tests in `tests/plugin/`.

## License

MIT — Copyright (c) 2026 pippirium. See [LICENSE](LICENSE). Third-party software information: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Tokscale's web application code (AGPL-3.0), compiled frontend data (CC BY 4.0) and logos are not reused or redistributed.
