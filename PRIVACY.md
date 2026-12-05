# Privacy

Token Usage is local-first. This document describes exactly what the plugin reads, stores and transmits.

## What the plugin reads

- Token usage reports produced locally by the Tokscale CLI (`--offline` mode), which itself reads the usage logs that AI coding agents already keep on your machine.
- The list of Orca workspaces, used only to attribute usage to workspace names (`workspace:read` capability).
- Its own settings and its own plugin storage.

The plugin never reads conversation contents, source code, agent prompts, credentials or tokens.

## What the plugin stores

- Aggregated usage facts and projections (dates, token counts, model/agent identifiers, cost estimates) in its own plugin storage area, as versioned generations with daily snapshots.
- Backups you export yourself, written only where you choose to save them.

## What leaves your machine

Nothing, except in these two cases:

1. **Plugin-managed CLI install or update** — only after your explicit approval, the plugin downloads the pinned Tokscale CLI package from the npm registry.
2. **Price and FX rate refresh** — the cost-estimation boundary is designed to fetch public price/FX data. This feature is not yet network-measured or enabled by default; cost displays as unknown/partial when rates are unavailable. No usage data is included in these requests by design.

There is **no telemetry, no analytics, no usage tracking, no crash reporting** in this plugin. Collection itself runs the Tokscale CLI in offline mode. Diagnostic output (stderr) is treated as potentially sensitive and is redacted before being stored or displayed.

## Your control

- Collection does not start until you explicitly enable it.
- You can disable the plugin or revoke its approvals at any time in Orca.
- Backup restore replaces local data only after showing a validated preview and requiring explicit confirmation.
