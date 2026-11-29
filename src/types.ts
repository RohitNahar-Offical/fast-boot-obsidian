import type { App, Plugin, PluginManifest } from "obsidian";

/**
 * Delay tiers controlling when a community plugin loads during Obsidian startup.
 * - `instant`: Loaded natively by Obsidian via `community-plugins.json`.
 * - `fast`: Loaded shortly after `workspace.onLayoutReady()` (~150ms default).
 * - `medium`: Loaded after the workspace settles (~2500ms default).
 * - `slow`: Loaded in the background well after boot (~6000ms default).
 * - `manual`: Not loaded automatically; load on-demand from Fast Boot.
 * - `disabled`: Disabled both natively and in Fast Boot.
 */
export type DelayTier = "instant" | "fast" | "medium" | "slow" | "manual" | "disabled";

export type PluginSortMode = "name" | "tier" | "duration";

export interface FastBootSettings {
	/** Per-plugin boot tier keyed by plugin ID. */
	pluginTiers: Record<string, DelayTier>;
	/** Last measured load duration (ms) per plugin ID, persisted across sessions. */
	pluginLoadHistory: Record<string, number>;
	/** Automatically assign recommended tiers to newly enabled plugins. */
	autoClassifyNewPlugins: boolean;
	/** Sort order for the plugin list in Settings. */
	sortBy: PluginSortMode;
	/** Delay (ms) after `onLayoutReady` before loading `fast` tier plugins. */
	fastDelayMs: number;
	/** Delay (ms) after `onLayoutReady` before loading `medium` tier plugins. */
	mediumDelayMs: number;
	/** Delay (ms) after `onLayoutReady` before loading `slow` tier plugins. */
	slowDelayMs: number;
	/** Yield gap (ms) between consecutive plugin loads to keep the UI responsive. */
	yieldBetweenPluginsMs: number;
	/** Show a brief summary notice once deferred loading completes. */
	showStartupNotice: boolean;
}

export const DEFAULT_SETTINGS: FastBootSettings = {
	pluginTiers: {},
	pluginLoadHistory: {},
	autoClassifyNewPlugins: true,
	sortBy: "tier",
	fastDelayMs: 150,
	mediumDelayMs: 2500,
	slowDelayMs: 6000,
	yieldBetweenPluginsMs: 40,
	showStartupNotice: true,
};

export type LoadState = "native" | "loaded" | "pending" | "error" | "idle";

export interface PluginLoadMetric {
	pluginId: string;
	tier: DelayTier;
	state: LoadState;
	durationMs: number | null;
	errorMessage?: string;
}

export interface ClassificationResult {
	tier: Exclude<DelayTier, "manual" | "disabled">;
	reason: string;
	bundleSizeKb: number | null;
}

/**
 * Undocumented internal Obsidian plugin manager surface used by lazy loaders.
 */
export interface InternalPluginsAPI {
	manifests: Record<string, PluginManifest>;
	plugins: Record<string, Plugin>;
	enabledPlugins: Set<string>;
	loadPlugin(id: string): Promise<Plugin | null | undefined>;
	unloadPlugin?(id: string): Promise<void>;
	enablePlugin?(id: string): Promise<boolean | void>;
	disablePlugin?(id: string): Promise<void>;
}

export interface AppWithInternalPlugins extends App {
	plugins: InternalPluginsAPI;
}

export const FAST_BOOT_PLUGIN_ID = "fast-boot";
