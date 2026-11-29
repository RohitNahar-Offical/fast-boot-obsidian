import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import type FastBootPlugin from "./main";
import { ClassificationResult, DelayTier, FAST_BOOT_PLUGIN_ID, PluginSortMode } from "./types";

const TIER_LABELS: Record<DelayTier, string> = {
	instant: "Instant (Native Boot)",
	fast: "Fast (After Layout)",
	medium: "Medium Delay",
	slow: "Slow Delay",
	manual: "Manual (On-Demand)",
	disabled: "Disabled",
};

const TIER_ORDER: Record<DelayTier, number> = {
	slow: 0,
	medium: 1,
	fast: 2,
	instant: 3,
	manual: 4,
	disabled: 5,
};

function formatDuration(ms: number): string {
	if (ms >= 1000) {
		return `${(ms / 1000).toFixed(2)} s`;
	}
	return `${ms} ms`;
}

/**
 * Settings tab for configuring Fast Boot delay tiers, auto-optimizing heavy
 * plugins, viewing saved cold-start time, and loading/restoring plugins.
 */
export class FastBootSettingTab extends PluginSettingTab {
	private readonly plugin: FastBootPlugin;
	private searchQuery = "";
	private recommendations = new Map<string, ClassificationResult>();

	constructor(app: App, plugin: FastBootPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	public display(): void {
		const { containerEl } = this;
		containerEl.empty();

		containerEl.createEl("h2", { text: "Fast Boot — Cold-Start Plugin Manager" });

		const summaryHost = containerEl.createDiv();
		this.renderSummaryCards(summaryHost);

		const note = containerEl.createDiv({ cls: "fast-boot-note" });
		note.setText(
			"Plugins set to Fast, Medium, Slow, or Manual are kept out of community-plugins.json so Obsidian skips them during cold boot, then loaded after the workspace is interactive. Core/layout plugins should stay on Instant."
		);

		this.renderTimingSettings(containerEl);
		this.renderBulkActions(containerEl);
		const listContainer = this.renderPluginList(containerEl);

		// Populate bundle-size estimates and classification reasons asynchronously.
		void this.populateRecommendations(summaryHost, listContainer);
	}

	private async populateRecommendations(
		summaryHost: HTMLElement,
		listContainer: HTMLElement
	): Promise<void> {
		const manifests = this.plugin.getInstalledManifests();
		const nextMap = new Map<string, ClassificationResult>();

		for (const [id, manifest] of Object.entries(manifests)) {
			if (id === FAST_BOOT_PLUGIN_ID) continue;
			const recorded =
				this.plugin.loader.getMetric(id)?.durationMs ??
				this.plugin.settings.pluginLoadHistory[id];
			const res = await this.plugin.classifier.classify(manifest, recorded);
			nextMap.set(id, res);
		}

		this.recommendations = nextMap;
		this.renderSummaryCards(summaryHost);
		this.renderPluginRows(listContainer);
	}

	private renderSummaryCards(summaryHost: HTMLElement): void {
		summaryHost.empty();
		const summary = summaryHost.createDiv({ cls: "fast-boot-summary" });
		const tiers = this.plugin.settings.pluginTiers;
		const manifests = this.plugin.getInstalledManifests();

		let instantCount = 0;
		let deferredCount = 0;
		let estimatedOnlyMs = 0;

		for (const id of Object.keys(manifests)) {
			if (id === FAST_BOOT_PLUGIN_ID) continue;
			const tier = tiers[id] ?? "disabled";
			if (tier === "instant") {
				instantCount++;
			} else if (tier === "fast" || tier === "medium" || tier === "slow" || tier === "manual") {
				deferredCount++;
				const hasMeasured =
					this.plugin.loader.getMetric(id)?.durationMs !== undefined &&
					this.plugin.loader.getMetric(id)?.durationMs !== null;
				const hasHistory = typeof this.plugin.settings.pluginLoadHistory[id] === "number";
				if (!hasMeasured && !hasHistory) {
					const rec = this.recommendations.get(id);
					estimatedOnlyMs += this.plugin.classifier.estimateDurationMs(
						rec?.bundleSizeKb ?? null,
						tier
					);
				}
			}
		}

		const layoutMs = this.plugin.loader.getLayoutReadyElapsedMs();
		const { savedMs } = this.plugin.loader.getSavedBootTimeMs(this.plugin.settings);
		const totalSavedMs = savedMs > 0 ? savedMs : estimatedOnlyMs;
		const savedLabel =
			totalSavedMs > 0
				? `${savedMs > 0 ? "" : "Est. "}~${formatDuration(totalSavedMs)}`
				: "—";

		this.createStatCard(summary, "Saved at Boot", savedLabel);
		this.createStatCard(summary, "Native Boot", `${instantCount} plugins`);
		this.createStatCard(summary, "Deferred", `${deferredCount} plugins`);
		this.createStatCard(summary, "Layout Ready", layoutMs !== null ? formatDuration(layoutMs) : "—");
	}

	private createStatCard(parent: HTMLElement, label: string, value: string): void {
		const card = parent.createDiv({ cls: "fast-boot-stat-card" });
		card.createDiv({ cls: "fast-boot-stat-label", text: label });
		card.createDiv({ cls: "fast-boot-stat-value", text: value });
	}

	private renderTimingSettings(containerEl: HTMLElement): void {
		containerEl.createEl("h3", { text: "Timing & Automation" });

		new Setting(containerEl)
			.setName("Auto-classify newly enabled plugins")
			.setDesc(
				"Automatically assign heavy plugins (e.g. Smart Connections, Excalidraw, large bundles) to Slow/Medium and lightweight ones to Fast."
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.autoClassifyNewPlugins).onChange(async (value) => {
					this.plugin.settings.autoClassifyNewPlugins = value;
					await this.plugin.saveSettings();
				})
			);

		this.addNumberSetting(
			containerEl,
			"Fast tier delay (ms)",
			"Delay after workspace layout is ready before loading Fast plugins.",
			this.plugin.settings.fastDelayMs,
			async (val) => {
				this.plugin.settings.fastDelayMs = val;
				await this.plugin.saveSettings();
			}
		);

		this.addNumberSetting(
			containerEl,
			"Medium tier delay (ms)",
			"Delay after workspace layout is ready before loading Medium plugins.",
			this.plugin.settings.mediumDelayMs,
			async (val) => {
				this.plugin.settings.mediumDelayMs = val;
				await this.plugin.saveSettings();
			}
		);

		this.addNumberSetting(
			containerEl,
			"Slow tier delay (ms)",
			"Delay after workspace layout is ready before loading Slow plugins.",
			this.plugin.settings.slowDelayMs,
			async (val) => {
				this.plugin.settings.slowDelayMs = val;
				await this.plugin.saveSettings();
			}
		);

		this.addNumberSetting(
			containerEl,
			"Yield between plugins (ms)",
			"Pause between consecutive deferred plugin loads to prevent UI stutter.",
			this.plugin.settings.yieldBetweenPluginsMs,
			async (val) => {
				this.plugin.settings.yieldBetweenPluginsMs = val;
				await this.plugin.saveSettings();
			}
		);

		new Setting(containerEl)
			.setName("Show startup completion notice")
			.setDesc("Display a summary notice with saved boot time after deferred plugins finish loading.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.showStartupNotice).onChange(async (value) => {
					this.plugin.settings.showStartupNotice = value;
					await this.plugin.saveSettings();
				})
			);
	}

	private addNumberSetting(
		containerEl: HTMLElement,
		name: string,
		desc: string,
		currentValue: number,
		onSave: (val: number) => Promise<void>
	): void {
		new Setting(containerEl)
			.setName(name)
			.setDesc(desc)
			.addText((text) =>
				text.setValue(String(currentValue)).onChange(async (raw) => {
					const parsed = Number.parseInt(raw.trim(), 10);
					if (!Number.isNaN(parsed) && parsed >= 0) {
						await onSave(parsed);
					}
				})
			);
	}

	private renderBulkActions(containerEl: HTMLElement): void {
		containerEl.createEl("h3", { text: "Quick Actions" });

		new Setting(containerEl)
			.setName("Auto-Optimize enabled plugins (Recommended)")
			.setDesc(
				"Automatically sorts enabled plugins into Instant, Fast, Medium, or Slow based on known heavy profiles, bundle size, and measured load times."
			)
			.addButton((btn) =>
				btn
					.setButtonText("Auto-Optimize")
					.setCta()
					.onClick(async () => {
						const { updatedCount, results } = await this.plugin.autoOptimizeEnabledPlugins();
						this.recommendations = results;
						new Notice(`Fast Boot: Auto-optimized ${updatedCount} plugin(s).`);
						this.display();
					})
			);

		new Setting(containerEl)
			.setName("Defer all currently enabled plugins (Medium tier)")
			.setDesc("Moves all enabled plugins (except Fast Boot) to Medium delay for fast cold start.")
			.addButton((btn) =>
				btn.setButtonText("Defer Enabled").onClick(async () => {
					const changed = await this.plugin.deferAllEnabled("medium");
					new Notice(`Fast Boot: Moved ${changed} plugin(s) to Medium delay.`);
					this.display();
				})
			);

		new Setting(containerEl)
			.setName("Load all pending plugins now")
			.setDesc("Immediately load any deferred plugins that have not loaded yet in this session.")
			.addButton((btn) =>
				btn.setButtonText("Load Pending").onClick(async () => {
					const count = await this.plugin.loader.loadAllPendingNow(this.plugin.settings);
					new Notice(`Fast Boot: Loaded ${count} pending plugin(s).`);
					this.display();
				})
			);

		new Setting(containerEl)
			.setName("Restore all deferred plugins to Instant (Native Boot)")
			.setDesc("Writes all Fast/Medium/Slow plugins back to community-plugins.json.")
			.addButton((btn) =>
				btn
					.setWarning()
					.setButtonText("Restore Native Boot")
					.onClick(async () => {
						const restored = await this.plugin.restoreAllToNative();
						new Notice(`Fast Boot: Restored ${restored} plugin(s) to Native Boot.`);
						this.display();
					})
			);
	}

	private renderPluginList(containerEl: HTMLElement): HTMLElement {
		containerEl.createEl("h3", { text: "Installed Plugins" });

		const searchWrap = containerEl.createDiv({ cls: "fast-boot-search-bar" });
		const filterSetting = new Setting(searchWrap).setName("Filter & sort plugins");

		filterSetting.addSearch((search) =>
			search
				.setPlaceholder("Search by name or ID...")
				.setValue(this.searchQuery)
				.onChange((val) => {
					this.searchQuery = val.trim().toLowerCase();
					this.renderPluginRows(listContainer);
				})
		);

		filterSetting.addDropdown((dropdown) => {
			dropdown.addOption("tier", "Sort: Boot Tier");
			dropdown.addOption("duration", "Sort: Heavy / Load Time");
			dropdown.addOption("name", "Sort: Name (A-Z)");
			dropdown.setValue(this.plugin.settings.sortBy);
			dropdown.onChange(async (val) => {
				this.plugin.settings.sortBy = val as PluginSortMode;
				await this.plugin.saveSettings();
				this.renderPluginRows(listContainer);
			});
		});

		const listContainer = containerEl.createDiv();
		this.renderPluginRows(listContainer);
		return listContainer;
	}

	private renderPluginRows(listContainer: HTMLElement): void {
		listContainer.empty();
		const manifests = this.plugin.getInstalledManifests();
		const sortBy = this.plugin.settings.sortBy;

		const sorted = Object.values(manifests)
			.filter((m) => m.id !== FAST_BOOT_PLUGIN_ID)
			.filter((m) => {
				if (!this.searchQuery) return true;
				return (
					m.name.toLowerCase().includes(this.searchQuery) ||
					m.id.toLowerCase().includes(this.searchQuery)
				);
			})
			.sort((a, b) => {
				if (sortBy === "tier") {
					const tierA = this.plugin.settings.pluginTiers[a.id] ?? "disabled";
					const tierB = this.plugin.settings.pluginTiers[b.id] ?? "disabled";
					const diff = TIER_ORDER[tierA] - TIER_ORDER[tierB];
					if (diff !== 0) return diff;
				} else if (sortBy === "duration") {
					const weightA = this.getPluginWeightScore(a.id);
					const weightB = this.getPluginWeightScore(b.id);
					if (weightA !== weightB) return weightB - weightA;
				}
				return a.name.localeCompare(b.name);
			});

		for (const manifest of sorted) {
			const currentTier = this.plugin.settings.pluginTiers[manifest.id] ?? "disabled";
			const metric = this.plugin.loader.getMetric(manifest.id);
			const recordedMs = metric?.durationMs ?? this.plugin.settings.pluginLoadHistory[manifest.id];
			const isLoaded = this.plugin.loader.isPluginLoaded(manifest.id);
			const rec = this.recommendations.get(manifest.id);

			const row = new Setting(listContainer).setClass("fast-boot-plugin-row");
			row.setName(manifest.name);

			const descParts = [`${manifest.id} • v${manifest.version}`];
			if (rec) {
				descParts.push(`Suggested: ${TIER_LABELS[rec.tier]} (${rec.reason})`);
			}
			row.setDesc(descParts.join(" — "));

			const badge = row.nameEl.createSpan({ cls: "fast-boot-badge" });
			if (metric?.state === "error") {
				badge.addClass("fast-boot-badge-error");
				badge.setText("Error");
			} else if (isLoaded) {
				badge.addClass("fast-boot-badge-loaded");
				badge.setText(recordedMs !== undefined && recordedMs !== null ? `Loaded (${recordedMs}ms)` : "Loaded");
			} else if (metric?.state === "pending") {
				badge.addClass("fast-boot-badge-pending");
				badge.setText(recordedMs !== undefined ? `Pending (~${recordedMs}ms)` : "Pending");
			} else if (recordedMs !== undefined) {
				badge.setText(`Last: ${recordedMs}ms`);
			} else {
				badge.setText("Not loaded");
			}

			if (!isLoaded && currentTier !== "disabled") {
				row.addButton((btn) =>
					btn.setButtonText("Load").onClick(async () => {
						const res = await this.plugin.loader.loadSinglePlugin(manifest.id, currentTier);
						if (res.state === "loaded") {
							new Notice(`Loaded ${manifest.name} in ${res.durationMs ?? 0}ms`);
						} else {
							new Notice(`Failed to load ${manifest.name}: ${res.errorMessage ?? "unknown error"}`);
						}
						this.renderPluginRows(listContainer);
					})
				);
			}

			row.addDropdown((dropdown) => {
				for (const [tierKey, label] of Object.entries(TIER_LABELS)) {
					dropdown.addOption(tierKey, label);
				}
				dropdown.setValue(currentTier);
				dropdown.onChange(async (nextVal) => {
					await this.plugin.setPluginTier(manifest.id, nextVal as DelayTier);
					this.renderPluginRows(listContainer);
				});
			});
		}
	}

	private getPluginWeightScore(pluginId: string): number {
		const live = this.plugin.loader.getMetric(pluginId)?.durationMs;
		if (typeof live === "number") return live;
		const hist = this.plugin.settings.pluginLoadHistory[pluginId];
		if (typeof hist === "number") return hist;
		return this.recommendations.get(pluginId)?.bundleSizeKb ?? 0;
	}
}
