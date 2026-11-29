import { Notice } from "obsidian";
import {
	AppWithInternalPlugins,
	DelayTier,
	FAST_BOOT_PLUGIN_ID,
	FastBootSettings,
	PluginLoadMetric,
} from "./types";

const DEFERRED_TIERS: ReadonlyArray<Exclude<DelayTier, "instant" | "manual" | "disabled">> = [
	"fast",
	"medium",
	"slow",
];

/**
 * Schedules and executes deferred plugin loading after Obsidian's layout is ready,
 * yielding between plugins so the UI stays responsive.
 */
export class DeferredLoader {
	private readonly app: AppWithInternalPlugins;
	private readonly metrics = new Map<string, PluginLoadMetric>();
	private readonly activeTimers = new Set<number>();
	private destroyed = false;
	private layoutReadyElapsedMs: number | null = null;
	private readonly bootTimestampMs: number;
	private readonly onLoadRecorded?: (pluginId: string, durationMs: number) => void;

	constructor(
		app: AppWithInternalPlugins,
		bootTimestampMs: number,
		onLoadRecorded?: (pluginId: string, durationMs: number) => void
	) {
		this.app = app;
		this.bootTimestampMs = bootTimestampMs;
		this.onLoadRecorded = onLoadRecorded;
	}

	public getLayoutReadyElapsedMs(): number | null {
		return this.layoutReadyElapsedMs;
	}

	public getMetrics(): Map<string, PluginLoadMetric> {
		return this.metrics;
	}

	public getMetric(pluginId: string): PluginLoadMetric | undefined {
		return this.metrics.get(pluginId);
	}

	/**
	 * Marks `onLayoutReady` completion and schedules all deferred tiers.
	 */
	public startSchedule(settings: FastBootSettings): void {
		if (this.destroyed) return;
		this.layoutReadyElapsedMs = Math.round(performance.now() - this.bootTimestampMs);

		// Record already-loaded native plugins.
		for (const id of Object.keys(this.app.plugins.plugins)) {
			if (id !== FAST_BOOT_PLUGIN_ID && !this.metrics.has(id)) {
				this.metrics.set(id, {
					pluginId: id,
					tier: settings.pluginTiers[id] ?? "instant",
					state: "native",
					durationMs: null,
				});
			}
		}

		const tierDelays: Record<(typeof DEFERRED_TIERS)[number], number> = {
			fast: Math.max(0, settings.fastDelayMs),
			medium: Math.max(0, settings.mediumDelayMs),
			slow: Math.max(0, settings.slowDelayMs),
		};

		let pendingTiers = 0;
		for (const tier of DEFERRED_TIERS) {
			const ids = this.getPluginIdsForTier(settings, tier);
			if (ids.length === 0) continue;

			pendingTiers++;
			for (const id of ids) {
				if (!this.isPluginLoaded(id)) {
					this.metrics.set(id, {
						pluginId: id,
						tier,
						state: "pending",
						durationMs: null,
					});
				}
			}

			const timerId = window.setTimeout(() => {
				this.activeTimers.delete(timerId);
				void this.loadBatch(ids, tier, settings.yieldBetweenPluginsMs).then(() => {
					pendingTiers--;
					if (pendingTiers === 0 && settings.showStartupNotice && !this.destroyed) {
						this.emitCompletionNotice();
					}
				});
			}, tierDelays[tier]);

			this.activeTimers.add(timerId);
		}
	}

	/**
	 * Loads a single plugin on-demand into the active session without mutating `community-plugins.json`.
	 */
	public async loadSinglePlugin(pluginId: string, tier: DelayTier): Promise<PluginLoadMetric> {
		if (this.isPluginLoaded(pluginId)) {
			const existing = this.metrics.get(pluginId);
			return (
				existing ?? {
					pluginId,
					tier,
					state: "loaded",
					durationMs: 0,
				}
			);
		}

		const start = performance.now();
		try {
			await this.app.plugins.loadPlugin(pluginId);
			const durationMs = Math.round(performance.now() - start);
			const metric: PluginLoadMetric = {
				pluginId,
				tier,
				state: "loaded",
				durationMs,
			};
			this.metrics.set(pluginId, metric);
			this.onLoadRecorded?.(pluginId, durationMs);
			return metric;
		} catch (err) {
			const durationMs = Math.round(performance.now() - start);
			const message = err instanceof Error ? err.message : String(err);
			const metric: PluginLoadMetric = {
				pluginId,
				tier,
				state: "error",
				durationMs,
				errorMessage: message,
			};
			this.metrics.set(pluginId, metric);
			console.error(`[Fast Boot] Failed to load "${pluginId}":`, err);
			return metric;
		}
	}

	/**
	 * Immediately loads all plugins currently marked `pending` across all deferred tiers.
	 */
	public async loadAllPendingNow(settings: FastBootSettings): Promise<number> {
		let count = 0;
		for (const tier of DEFERRED_TIERS) {
			const ids = this.getPluginIdsForTier(settings, tier);
			for (const id of ids) {
				if (!this.isPluginLoaded(id) && !this.destroyed) {
					await this.loadSinglePlugin(id, tier);
					count++;
					await this.yieldFrame(settings.yieldBetweenPluginsMs);
				}
			}
		}
		return count;
	}

	public isPluginLoaded(pluginId: string): boolean {
		return Boolean(this.app.plugins.plugins[pluginId]);
	}

	public destroy(): void {
		this.destroyed = true;
		for (const timerId of this.activeTimers) {
			window.clearTimeout(timerId);
		}
		this.activeTimers.clear();
	}

	private getPluginIdsForTier(settings: FastBootSettings, tier: DelayTier): string[] {
		const manifests = this.app.plugins.manifests;
		return Object.entries(settings.pluginTiers)
			.filter(([id, assigned]) => id !== FAST_BOOT_PLUGIN_ID && assigned === tier && id in manifests)
			.map(([id]) => id);
	}

	private async loadBatch(ids: string[], tier: DelayTier, yieldMs: number): Promise<void> {
		for (const id of ids) {
			if (this.destroyed) return;
			await this.loadSinglePlugin(id, tier);
			if (yieldMs > 0) {
				await this.yieldFrame(yieldMs);
			}
		}
	}

	private yieldFrame(ms: number): Promise<void> {
		return new Promise((resolve) => {
			const timerId = window.setTimeout(() => {
				this.activeTimers.delete(timerId);
				resolve();
			}, Math.max(0, ms));
			this.activeTimers.add(timerId);
		});
	}

	/**
	 * Returns total cold-start time (ms) saved by deferring non-instant plugins,
	 * using live session metrics first and falling back to persisted history.
	 */
	public getSavedBootTimeMs(settings: FastBootSettings): { savedMs: number; deferredCount: number } {
		let savedMs = 0;
		let deferredCount = 0;

		for (const [id, tier] of Object.entries(settings.pluginTiers)) {
			if (id === FAST_BOOT_PLUGIN_ID) continue;
			if (tier !== "fast" && tier !== "medium" && tier !== "slow" && tier !== "manual") continue;
			deferredCount++;

			const live = this.metrics.get(id);
			if (live?.durationMs !== null && live?.durationMs !== undefined) {
				savedMs += live.durationMs;
			} else if (typeof settings.pluginLoadHistory[id] === "number") {
				savedMs += settings.pluginLoadHistory[id];
			}
		}

		return { savedMs, deferredCount };
	}

	private emitCompletionNotice(): void {
		const loaded = Array.from(this.metrics.values()).filter((m) => m.state === "loaded");
		if (loaded.length === 0) return;
		const totalMs = loaded.reduce((sum, m) => sum + (m.durationMs ?? 0), 0);
		const layoutPart = this.layoutReadyElapsedMs !== null ? `Workspace ready in ${this.layoutReadyElapsedMs}ms • ` : "";
		new Notice(
			`Fast Boot: ${layoutPart}saved ~${totalMs}ms at boot across ${loaded.length} deferred plugin(s).`,
			5000
		);
	}
}
