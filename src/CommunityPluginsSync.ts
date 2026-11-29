import type { App } from "obsidian";
import { DelayTier, FAST_BOOT_PLUGIN_ID } from "./types";

/**
 * Reads and updates `.obsidian/community-plugins.json` safely so only `instant`
 * plugins (plus `fast-boot` itself) are loaded synchronously by Obsidian on cold start.
 */
export class CommunityPluginsSync {
	private readonly app: App;

	constructor(app: App) {
		this.app = app;
	}

	private getConfigPath(): string {
		return `${this.app.vault.configDir}/community-plugins.json`;
	}

	/**
	 * Reads the current list of natively enabled plugin IDs from `community-plugins.json`.
	 */
	public async readNativeEnabledIds(): Promise<string[]> {
		const path = this.getConfigPath();
		try {
			const exists = await this.app.vault.adapter.exists(path);
			if (!exists) return [];
			const raw = await this.app.vault.adapter.read(path);
			const parsed: unknown = JSON.parse(raw);
			if (Array.isArray(parsed)) {
				return parsed.filter((id): id is string => typeof id === "string");
			}
		} catch (err) {
			console.error("[Fast Boot] Failed to read community-plugins.json:", err);
		}
		return [];
	}

	/**
	 * Writes the list of natively enabled plugin IDs back to `community-plugins.json`.
	 * Always keeps `fast-boot` present so the manager itself continues to boot.
	 */
	public async writeNativeEnabledIds(ids: string[]): Promise<void> {
		const unique = Array.from(new Set(ids));
		if (!unique.includes(FAST_BOOT_PLUGIN_ID)) {
			unique.push(FAST_BOOT_PLUGIN_ID);
		}
		const path = this.getConfigPath();
		await this.app.vault.adapter.write(path, JSON.stringify(unique, null, 2) + "\n");
	}

	/**
	 * Synchronizes `community-plugins.json` with the configured `pluginTiers` map.
	 * Only plugins assigned to `instant` (and `fast-boot` itself) remain in `community-plugins.json`.
	 */
	public async syncWithTiers(pluginTiers: Record<string, DelayTier>): Promise<void> {
		const currentNative = await this.readNativeEnabledIds();
		const nextNative: string[] = [];

		// Preserve existing order for plugins that remain instant.
		for (const id of currentNative) {
			if (id === FAST_BOOT_PLUGIN_ID || pluginTiers[id] === "instant" || !(id in pluginTiers)) {
				nextNative.push(id);
			}
		}

		// Append any newly promoted instant plugins that weren't in the native list.
		for (const [id, tier] of Object.entries(pluginTiers)) {
			if (id !== FAST_BOOT_PLUGIN_ID && tier === "instant" && !nextNative.includes(id)) {
				nextNative.push(id);
			}
		}

		await this.writeNativeEnabledIds(nextNative);
	}
}
