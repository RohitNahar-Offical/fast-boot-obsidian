# Fast Boot v1.0.0

Initial public release of **Fast Boot**, a cold-start plugin manager for Obsidian.

## Highlights
- **Staggered Boot Tiers**: Keep heavy or non-essential plugins out of `community-plugins.json` at cold boot and load them after `workspace.onLayoutReady()` in `Fast`, `Medium`, `Slow`, or `Manual` tiers with configurable frame-yielding pauses.
- **Smart Auto-Optimize & Auto-Classify**: Automatically classifies enabled plugins into `Instant`, `Fast`, `Medium`, or `Slow` using known heavyweight/essential profiles, `main.js` bundle size, and persisted load durations.
- **Saved Cold-Start Time Profiler**: Tracks per-plugin load durations across sessions and displays **Saved at Boot**, **Layout Ready**, **Native Boot**, and **Deferred** metrics in Settings, startup notices, and the Command Palette.
- **Filter, Sort & One-Click Recovery**: Search installed plugins, sort by Boot Tier / Heavy Load Time / Name, load pending plugins on demand, or restore all plugins to native boot in one click.
