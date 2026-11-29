import { Notice, Plugin, PluginManifest } from "obsidian";
import { CommunityPluginsSync } from "./CommunityPluginsSync";
import { DeferredLoader } from "./DeferredLoader";
import { FastBootSettingTab } from "./FastBootSettingTab";
import { PluginClassifier } from "./PluginClassifier";
import {
	AppWithInternalPlugins,
	ClassificationResult,
	DEFAULT_SETTINGS,
	DelayTier,
	FAST_BOOT_PLUGIN_ID,
	FastBootSettings,
} from "./types";

/**
 * Fast Boot plugin: keeps `onload()` minimal and schedules deferred community plugins
 * after `workspace.onLayoutReady()` to minimize Obsidian cold-start blocking.
 */
export default class FastBootPlugin extends Plugin {
	public settings: FastBootSettings = { ...DEFAULT_SETTINGS };
	public loader!: DeferredLoader;
	public classifier!: PluginClassifier;
	private communitySync!: CommunityPluginsSync;
	private saveHistoryTimer: number | null = null;

	public async onload(): Promise<void> {
		const bootStartMs = performance.now();
		const internalApp = this.app as AppWithInternalPlugins;

		this.communitySync = new CommunityPluginsSync(this.app);
		this.classifier = new PluginClassifier(this.app);
		this.loader = new DeferredLoader(internalApp, bootStartMs, (id, durationMs) => {
			this.settings.pluginLoadHistory[id] = durationMs;
			this.scheduleHistorySave();
		});

		await this.loadSettings();
		this.addSettingTab(new FastBootSettingTab(this.app, this));
		this.registerCommands();

		// Defer both discovery sync and plugin loading until Obsidian's workspace is ready.
		this.app.workspace.onLayoutReady(() => {
			void this.reconcileWithNativeConfig().then(() => {
				this.loader.startSchedule(this.settings);
			});
		});
	}

	public onunload(): void {
		if (this.saveHistoryTimer !== null) {
			window.clearTimeout(this.saveHistoryTimer);
			this.saveHistoryTimer = null;
		}
		this.loader?.destroy();
	}

	public getInstalledManifests(): Record<string, PluginManifest> {
		return (this.app as AppWithInternalPlugins).plugins.manifests ?? {};
	}

	public async loadSettings(): Promise<void> {
		const raw = (await this.loadData()) as Partial<FastBootSettings> | null;
		this.settings = {
			...DEFAULT_SETTINGS,
			...(raw ?? {}),
			pluginTiers: { ...(raw?.pluginTiers ?? {}) },
			pluginLoadHistory: { ...(raw?.pluginLoadHistory ?? {}) },
		};
	}

	public async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	/**
	 * Updates a single plugin's boot tier and syncs `community-plugins.json`.
	 */
	public async setPluginTier(pluginId: string, tier: DelayTier): Promise<void> {
		this.settings.pluginTiers[pluginId] = tier;
		await this.saveSettings();
		await this.communitySync.syncWithTiers(this.settings.pluginTiers);
	}

	/**
	 * Automatically classifies all active/enabled plugins into optimal tiers
	 * (`instant`, `fast`, `medium`, `slow`) using known profiles, bundle size,
	 * and historical load times.
	 */
	public async autoOptimizeEnabledPlugins(): Promise<{
		updatedCount: number;
		results: Map<string, ClassificationResult>;
	}> {
		const manifests = this.getInstalledManifests();
		const nativeIds = new Set(await this.communitySync.readNativeEnabledIds());
		const results = new Map<string, ClassificationResult>();
		let updatedCount = 0;

		for (const [id, manifest] of Object.entries(manifests)) {
			if (id === FAST_BOOT_PLUGIN_ID) continue;

			const currentTier = this.settings.pluginTiers[id];
			const isActive =
				nativeIds.has(id) ||
				(currentTier !== undefined && currentTier !== "disabled");

			if (!isActive) continue;

			const recordedMs =
				this.loader.getMetric(id)?.durationMs ?? this.settings.pluginLoadHistory[id];
			const classification = await this.classifier.classify(manifest, recordedMs);
			results.set(id, classification);

			if (this.settings.pluginTiers[id] !== classification.tier) {
				this.settings.pluginTiers[id] = classification.tier;
				updatedCount++;
			}
		}

		await this.saveSettings();
		await this.communitySync.syncWithTiers(this.settings.pluginTiers);
		return { updatedCount, results };
	}

	/**
	 * Moves all currently native-enabled plugins (except `fast-boot`) into the target deferred tier.
	 */
	public async deferAllEnabled(targetTier: Exclude<DelayTier, "instant" | "disabled">): Promise<number> {
		const nativeIds = await this.communitySync.readNativeEnabledIds();
		let changed = 0;
		for (const id of nativeIds) {
			if (id === FAST_BOOT_PLUGIN_ID) continue;
			if (this.settings.pluginTiers[id] !== targetTier) {
				this.settings.pluginTiers[id] = targetTier;
				changed++;
			}
		}
		await this.saveSettings();
		await this.communitySync.syncWithTiers(this.settings.pluginTiers);
		return changed;
	}

	/**
	 * Restores all deferred plugins back to `instant` (native Obsidian boot).
	 */
	public async restoreAllToNative(): Promise<number> {
		let restored = 0;
		for (const [id, tier] of Object.entries(this.settings.pluginTiers)) {
			if (id === FAST_BOOT_PLUGIN_ID) continue;
			if (tier === "fast" || tier === "medium" || tier === "slow" || tier === "manual") {
				this.settings.pluginTiers[id] = "instant";
				restored++;
			}
		}
		await this.saveSettings();
		await this.communitySync.syncWithTiers(this.settings.pluginTiers);
		return restored;
	}

	/**
	 * Ensures newly enabled native plugins are tracked and optionally auto-classified
	 * so heavy plugins are deferred on subsequent boots.
	 */
	private async reconcileWithNativeConfig(): Promise<void> {
		const nativeIds = await this.communitySync.readNativeEnabledIds();
		const manifests = this.getInstalledManifests();
		let dirty = false;
		let syncedNeeded = false;

		for (const id of nativeIds) {
			if (id === FAST_BOOT_PLUGIN_ID || id in this.settings.pluginTiers) continue;

			if (this.settings.autoClassifyNewPlugins && manifests[id]) {
				const classification = await this.classifier.classify(
					manifests[id],
					this.settings.pluginLoadHistory[id]
				);
				this.settings.pluginTiers[id] = classification.tier;
				if (classification.tier !== "instant") {
					syncedNeeded = true;
				}
			} else {
				this.settings.pluginTiers[id] = "instant";
			}
			dirty = true;
		}

		if (dirty) {
			await this.saveSettings();
		}
		if (syncedNeeded) {
			await this.communitySync.syncWithTiers(this.settings.pluginTiers);
		}
	}

	private scheduleHistorySave(): void {
		if (this.saveHistoryTimer !== null) {
			window.clearTimeout(this.saveHistoryTimer);
		}
		this.saveHistoryTimer = window.setTimeout(() => {
			this.saveHistoryTimer = null;
			void this.saveSettings();
		}, 1000);
	}

	private registerCommands(): void {
		this.addCommand({
			id: "auto-optimize-tiers",
			name: "Auto-optimize plugin boot tiers",
			callback: async () => {
				const { updatedCount } = await this.autoOptimizeEnabledPlugins();
				new Notice(`Fast Boot: Auto-optimized ${updatedCount} plugin(s) for faster cold start.`);
			},
		});

		this.addCommand({
			id: "load-all-pending",
			name: "Load all pending deferred plugins now",
			callback: async () => {
				const count = await this.loader.loadAllPendingNow(this.settings);
				new Notice(`Fast Boot: Loaded ${count} pending plugin(s).`);
			},
		});

		this.addCommand({
			id: "show-startup-report",
			name: "Show cold-start timing report",
			callback: () => {
				const layoutMs = this.loader.getLayoutReadyElapsedMs();
				const { savedMs, deferredCount } = this.loader.getSavedBootTimeMs(this.settings);
				new Notice(
					`Fast Boot: Layout ready in ${layoutMs ?? "?"}ms | Saved ~${savedMs}ms at boot across ${deferredCount} deferred plugin(s).`,
					6000
				);
			},
		});

		this.addCommand({
			id: "restore-native-boot",
			name: "Restore all deferred plugins to native boot",
			callback: async () => {
				const restored = await this.restoreAllToNative();
				new Notice(`Fast Boot: Restored ${restored} plugin(s) to native boot.`);
			},
		});
	}
}
