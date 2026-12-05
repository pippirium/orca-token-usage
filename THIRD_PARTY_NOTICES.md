# Third-party notices

Audit performed on 2026-12-05 against the actual distributable: the repository contents, which are exactly what Orca installs as the plugin folder.

## Distribution contents

- The plugin source and documentation: MIT License, Copyright (c) 2026 pippirium. Full text in [LICENSE](LICENSE).
- **No runtime npm dependencies.** The lockfile carries only the `typescript` devDependency, and the plugin code imports nothing but Node.js built-in modules and the Orca host API (`orca` / `orca/worker`). No third-party libraries, images, fonts or data files are redistributed.
- TypeScript (Apache-2.0, Copyright Microsoft) is a development-time typechecking tool only; no compiled output is bundled because Orca transpiles TSX at load time.

## Tokscale CLI (external execution, not bundled)

- Project: [Tokscale](https://github.com/junhoyeo/tokscale)
- Copyright (c) 2025 Junho Yeo
- License: MIT — [upstream LICENSE](https://github.com/junhoyeo/tokscale/blob/main/LICENSE)
- Use: external CLI for local token usage aggregation
- Version: 4.23.1 (pinned adapter contract)
- Distribution: **not bundled with the plugin**. Only after explicit user approval, the pinned release is installed into a plugin-managed directory from the official npm registry packages. An npm metadata audit (2026-11-29) verified that all 11 alias/loader/native packages are MIT-licensed and carry no install lifecycle scripts. User-managed existing CLI installations are never updated by the plugin.

The licenses of the Tokscale CLI and its dependencies are those of the upstream artifacts at the version the user approves. The plugin is not a redistributor; it presents the pinned version before install and re-verifies upstream changes when the pin moves.

Token Usage is an independent plugin and is not affiliated with or endorsed by Tokscale.

## Not reused

- Tokscale's web application code (AGPL-3.0), its compiled frontend data (CC BY 4.0) and its logos are never reused or redistributed.

## Open items

- Price and FX rate providers are not yet selected or network-measured. Before that feature is enabled, the provider, its terms and any required attribution will be added here, and offline partial display will be preserved.

## How to read this in the app

The settings tab of the Token Usage panel shows an offline summary of these notices. Normal dashboard surfaces carry no promotional upstream branding.
