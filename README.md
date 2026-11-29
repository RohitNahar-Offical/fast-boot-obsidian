# Fast Boot — Cold-Start Plugin Manager for Obsidian

Reduce Obsidian's cold-start loading time by keeping heavy or non-essential community plugins out of the synchronous boot path and loading them in staggered, frame-yielding background tiers after your workspace is interactive.

---

## How It Works

By default, Obsidian reads `.obsidian/community-plugins.json` on launch and initializes every enabled plugin sequentially **before** releasing the UI. With 15–50+ plugins, cold starts can take 10–40 seconds (especially on mobile).

**Fast Boot** solves this by:
1. Keeping deferred plugins (`Fast`, `Medium`, `Slow`, `Manual`) **out of `community-plugins.json`** so Obsidian skips them during cold boot.
2. Waiting for `app.workspace.onLayoutReady()` so your notes and UI become interactive immediately.
3. Loading deferred plugins in staggered batches (`fast` → `medium` → `slow`) via `app.plugins.loadPlugin(id)` **without** mutating `community-plugins.json` on disk—avoiding Obsidian Sync / iCloud / crash-desync conflicts.
4. Yielding between consecutive plugin loads (`40ms` default) so the UI remains responsive.

---

## Features

- **Boot Delay Tiers**:
  - **Instant (Native Boot)**: Loaded normally by Obsidian at startup (recommended for core theme, CSS, and layout plugins).
  - **Fast (After Layout)**: Loaded shortly after `onLayoutReady()` (`150ms` default).
  - **Medium Delay**: Loaded after the workspace settles (`2500ms` default).
  - **Slow Delay**: Loaded in the background well after boot (`6000ms` default).
  - **Manual (On-Demand)**: Never auto-loaded; load anytime with one click in Settings.
  - **Disabled**: Disabled both natively and in Fast Boot.
- **Smart Auto-Optimize & Auto-Classify**:
  - Automatically classifies enabled plugins into `Instant`, `Fast`, `Medium`, or `Slow` using:
    - Known heavyweight profiles (e.g., `smart-connections`, `obsidian-excalidraw-plugin`, `infranodus-graph-view`, `obsidian-linter`, `plugin-pulse`, etc.)
    - Known essential UI/layout profiles (e.g., `obsidian-minimal-settings`, `obsidian-style-settings`, `colorful-folders`, `iconic`, `notebook-navigator`, `pane-relief`)
    - `main.js` bundle size (`>= 450 KB` → `Slow`, `>= 140 KB` → `Medium`, `< 140 KB` → `Fast`)
    - Persisted historical load durations (`>= 220 ms` → `Slow`, `>= 75 ms` → `Medium`)
  - **Auto-classify newly enabled plugins** automatically assigns a tier when you enable a new plugin.
- **Saved Cold-Start Time Profiler**:
  - Records exact `performance.now()` load durations per plugin across sessions.
  - Displays **Saved at Boot**, **Native Boot**, **Deferred**, and **Layout Ready** stat cards in Settings, plus a startup completion notice and Command Palette report.
- **Filter & Sort**:
  - Search installed plugins by name or ID, and sort by **Boot Tier**, **Heavy / Load Time**, or **Name (A-Z)**.
- **One-Click Recovery**:
  - **Restore Native Boot** writes all deferred plugins back into `community-plugins.json` at any time.

---

## Commands

Open the Command Palette (`Ctrl/Cmd + P`) and search for **Fast Boot**:
- `Fast Boot: Auto-optimize plugin boot tiers`
- `Fast Boot: Load all pending deferred plugins now`
- `Fast Boot: Show cold-start timing report`
- `Fast Boot: Restore all deferred plugins to native boot`

---

## Important Notes & Limitations

- **Core Obsidian boot**: Electron/Capacitor startup, vault metadata indexing, and core plugins run before any community plugin loads and cannot be deferred by a plugin.
- **Internal API**: Fast Boot uses Obsidian's internal `app.plugins.loadPlugin(id)` and `app.plugins.manifests` APIs (the same mechanism used by other lazy-loading plugins).
- **Native Community Plugins list**: Because deferred plugins are excluded from `community-plugins.json` at boot, they appear "off" in Obsidian's native *Community plugins* list until loaded. Manage their boot tiers inside **Settings → Fast Boot**.

---

## Installation

### Manual Installation
1. Download `main.js`, `manifest.json`, and `styles.css` from the repository or build from source.
2. Place them in `<vault>/.obsidian/plugins/fast-boot/`.
3. Enable **Fast Boot** in **Settings → Community plugins**.
4. Open **Settings → Fast Boot** and click **Auto-Optimize**.

### Build from Source
```bash
npm install
npm run build
```

For development watch mode:
```bash
npm run dev
```
