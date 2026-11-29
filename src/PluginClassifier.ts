import type { App, PluginManifest } from "obsidian";
import { ClassificationResult, DelayTier, FAST_BOOT_PLUGIN_ID } from "./types";

/**
 * Plugins that directly control core theme/CSS, workspace layout, or immediate
 * visual navigation and should stay on `instant` (native boot).
 */
const ESSENTIAL_INSTANT_IDS = new Set<string>([
	FAST_BOOT_PLUGIN_ID,
	"obsidian-minimal-settings",
	"obsidian-style-settings",
	"pane-relief",
	"beautitab",
	"notebook-navigator",
	"folder-notes",
	"colorful-folders",
	"iconic",
	"special-callouts",
	"obsidian-admonition",
	"obsidian-list-callouts",
	"callout-manager",
	"supercharged-links-obsidian",
	"obsidian-hover-editor",
]);

/**
 * Known heavyweight plugins (large bundles, vector/embedding indexes, canvas
 * engines, linters, or background fetchers) that should default to `slow`.
 */
const KNOWN_HEAVY_SLOW_IDS = new Set<string>([
	"smart-connections",
	"obsidian-excalidraw-plugin",
	"infranodus-graph-view",
	"simple-graph-builder",
	"obsidian-linter",
	"plugin-pulse",
	"vault-pet",
	"zengotchi",
	"note-gallery",
	"obsidian-book-search-plugin",
	"obsidian-wikipedia",
	"convert-url-to-iframe",
	"notetweet",
]);

/**
 * Known medium-weight plugins (query engines, templaters, autocomplete, galleries)
 * that benefit from `medium` delay after layout settles.
 */
const KNOWN_MEDIUM_IDS = new Set<string>([
	"dataview",
	"templater-obsidian",
	"various-complements",
	"simple-gallery",
	"inkstone-annotations",
	"quickadd",
	"periodic-notes",
	"calendar",
	"note-refactor-obsidian",
	"obsidian42-brat",
]);

const HEAVY_BUNDLE_KB = 450;
const MEDIUM_BUNDLE_KB = 140;
const HEAVY_DURATION_MS = 220;
const MEDIUM_DURATION_MS = 75;

/**
 * Classifies Obsidian plugins into optimal boot tiers using known plugin profiles,
 * `main.js` bundle size, and historical measured load durations.
 */
export class PluginClassifier {
	private readonly app: App;

	constructor(app: App) {
		this.app = app;
	}

	/**
	 * Recommends the best boot tier for a single plugin.
	 */
	public async classify(
		manifest: PluginManifest,
		recordedDurationMs?: number
	): Promise<ClassificationResult> {
		const id = manifest.id;
		const bundleSizeKb = await this.getBundleSizeKb(manifest);

		if (ESSENTIAL_INSTANT_IDS.has(id)) {
			return {
				tier: "instant",
				reason: "Essential UI / layout",
				bundleSizeKb,
			};
		}

		if (KNOWN_HEAVY_SLOW_IDS.has(id)) {
			return {
				tier: "slow",
				reason: bundleSizeKb !== null ? `Known heavy (${bundleSizeKb} KB)` : "Known heavy plugin",
				bundleSizeKb,
			};
		}

		if (recordedDurationMs !== undefined) {
			if (recordedDurationMs >= HEAVY_DURATION_MS) {
				return {
					tier: "slow",
					reason: `Measured ${recordedDurationMs}ms`,
					bundleSizeKb,
				};
			}
			if (recordedDurationMs >= MEDIUM_DURATION_MS) {
				return {
					tier: "medium",
					reason: `Measured ${recordedDurationMs}ms`,
					bundleSizeKb,
				};
			}
		}

		if (KNOWN_MEDIUM_IDS.has(id)) {
			return {
				tier: "medium",
				reason: bundleSizeKb !== null ? `Medium profile (${bundleSizeKb} KB)` : "Medium profile",
				bundleSizeKb,
			};
		}

		if (bundleSizeKb !== null) {
			if (bundleSizeKb >= HEAVY_BUNDLE_KB) {
				return {
					tier: "slow",
					reason: `Large bundle (${bundleSizeKb} KB)`,
					bundleSizeKb,
				};
			}
			if (bundleSizeKb >= MEDIUM_BUNDLE_KB) {
				return {
					tier: "medium",
					reason: `Medium bundle (${bundleSizeKb} KB)`,
					bundleSizeKb,
				};
			}
			return {
				tier: "fast",
				reason: `Lightweight (${bundleSizeKb} KB)`,
				bundleSizeKb,
			};
		}

		return {
			tier: "fast",
			reason: "Lightweight default",
			bundleSizeKb: null,
		};
	}

	/**
	 * Estimates cold-start time (ms) for a plugin when no measured duration exists yet,
	 * based on its `main.js` bundle size.
	 */
	public estimateDurationMs(bundleSizeKb: number | null, tier: DelayTier): number {
		if (bundleSizeKb !== null) {
			// Conservative parse + onload estimate (~0.35ms per KB, minimum 15ms).
			return Math.max(15, Math.round(bundleSizeKb * 0.35));
		}
		if (tier === "slow") return 250;
		if (tier === "medium") return 95;
		if (tier === "fast") return 30;
		return 0;
	}

	public async getBundleSizeKb(manifest: PluginManifest): Promise<number | null> {
		const dir = manifest.dir ?? `${this.app.vault.configDir}/plugins/${manifest.id}`;
		const mainJsPath = `${dir}/main.js`;
		try {
			const stat = await this.app.vault.adapter.stat(mainJsPath);
			if (stat && typeof stat.size === "number") {
				return Math.max(1, Math.round(stat.size / 1024));
			}
		} catch {
			// Ignore missing/inaccessible main.js
		}
		return null;
	}
}
