import type { InlineExtension, ProjectTrustStore } from "@earendil-works/pi-coding-agent";
import { createCodemodeExtension, createToolSearchExtension, DefaultResourceLoader, getAgentDir, SettingsManager } from "@earendil-works/pi-coding-agent";
import { createLogger } from "../log";
import type { PermissionConfirm, PermissionModeRef } from "../permissions/extension";
import { resolveProjectTrust, type TrustOptionInternal } from "./trust";

const log = createLogger("backend");

export type ExtensionFactoryBuilder = (
	cwd: string,
	confirm: PermissionConfirm | undefined,
	modeRef?: PermissionModeRef,
	getSkillFiles?: () => readonly string[],
) => InlineExtension[];

export class ProjectResourceLoader {
	constructor(
		private readonly deps: {
			trustStore: ProjectTrustStore;

			ask: (cwd: string, options: TrustOptionInternal[]) => Promise<number | undefined>;

			canAsk: () => boolean;

			buildExtensions: ExtensionFactoryBuilder;

			projectTrust?: boolean;

			desktopIntegration?: {
				appendSystemPrompt: string[] | (() => string[]);
				additionalSkillPaths: string[];
			};

			warmSkillPrefs?: () => Promise<unknown>;

			getDisabledSkills?: (cwd: string) => ReadonlySet<string>;
		},
	) {}

	async load(
		cwd: string,
		options?: {
			askTrust?: boolean;
			confirm?: PermissionConfirm;
			modeRef?: PermissionModeRef;
		},
	): Promise<{
		settingsManager: SettingsManager;
		resourceLoader: DefaultResourceLoader;
	}> {
		const agentDir = getAgentDir();
		const settingsManager = SettingsManager.create(cwd, agentDir, { projectTrusted: false });

		await this.deps.warmSkillPrefs?.();
		const resourceLoader: DefaultResourceLoader = new DefaultResourceLoader({
			cwd,
			agentDir,
			settingsManager,
			extensionFactories: [
                // SDK embedding does not register CLI built-ins automatically.
                // Keep these as genuine built-ins so Pi's settings control their activation.
                { name: "codemode", factory: createCodemodeExtension(), builtin: true, replaceable: true },
                { name: "tool-search", factory: createToolSearchExtension(), builtin: true, replaceable: true },
                ...this.deps.buildExtensions(cwd, options?.confirm, options?.modeRef, () =>
                    resourceLoader.getSkills().skills.map((skill) => skill.filePath),
                ),
            ],
			...(this.deps.getDisabledSkills
				? {
						skillsOverride: (base) => {
							const disabled = this.deps.getDisabledSkills?.(cwd);
							if (!disabled || disabled.size === 0) return base;
							return {
								...base,
								skills: base.skills.map((skill) =>
									disabled.has(skill.name) && !skill.disableModelInvocation
										? { ...skill, disableModelInvocation: true }
										: skill,
								),
							};
						},
					}
				: {}),
			...(this.deps.desktopIntegration
				? {
						// Compose with Pi's discovered APPEND_SYSTEM.md instead of replacing it.
						appendSystemPromptOverride: (base) => {
							const prompt = this.deps.desktopIntegration?.appendSystemPrompt;
							return [...(typeof prompt === "function" ? prompt() : (prompt ?? [])), ...base];
						},
						additionalSkillPaths: this.deps.desktopIntegration.additionalSkillPaths,
					}
				: {}),
		});
		if (this.deps.projectTrust === false) {
			settingsManager.setProjectTrusted(true);
			await resourceLoader.reload();
			return { settingsManager, resourceLoader };
		}
		await resourceLoader.reload({
			resolveProjectTrust: async () => {
				const trusted = await resolveProjectTrust({
					cwd,
					trustStore: this.deps.trustStore,
					defaultProjectTrust: settingsManager.getDefaultProjectTrust(),
					askUser:
						options?.askTrust !== false && this.deps.canAsk()
							? (dir, opts) => this.deps.ask(dir, opts)
							: undefined,
				});
				log.info("project trust resolved", cwd, { trusted });
				return trusted;
			},
		});
		return { settingsManager, resourceLoader };
	}

	async ensureTrust(cwd: string): Promise<boolean> {
		const settingsManager = SettingsManager.create(cwd, getAgentDir(), { projectTrusted: false });
		const trusted = await resolveProjectTrust({
			cwd,
			trustStore: this.deps.trustStore,
			defaultProjectTrust: settingsManager.getDefaultProjectTrust(),
			askUser: this.deps.canAsk() ? (dir, o) => this.deps.ask(dir, o) : undefined,
		});
		log.info("project trust ensured", cwd, { trusted });
		return trusted;
	}
}
