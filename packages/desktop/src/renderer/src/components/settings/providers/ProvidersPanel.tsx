import type { ProviderInfo } from "@tcode/shared";
import { useMemo, useState } from "react";
import { useT } from "../../../i18n";
import { useSettingsStore } from "../../../stores/settings";
import { SkillsPanel } from "../SkillsPanel";
import { CustomProviderForm } from "./CustomProviderForm";
import { LoginDialog } from "./LoginDialog";
import { ManagedProviderGroupRow } from "./ManagedProviderGroupRow";
import { ProviderRow } from "./ProviderRow";
import { SubagentPanel } from "./SubagentPanel";

type ModelSettingsTab = "providers" | "subagents" | "skills";

export function ProvidersPanel() {
	const t = useT();
	const [tab, setTab] = useState<ModelSettingsTab>("providers");
	const providers = useSettingsStore((s) => s.providers);
	const loading = useSettingsStore((s) => s.loading);
	const error = useSettingsStore((s) => s.error);

	// Offer OpenAI sign-in before the provider has credentials. Other providers keep
	// their existing visibility behavior; Pi remains the source of auth state.
	const visibleProviders = useMemo(
		() =>
			providers.filter(
				(provider) =>
					provider.configured ||
					provider.custom ||
					provider.managed ||
					(provider.id === "openai" && !!provider.oauth),
			),
		[providers],
	);

	return (
		<div>
			<div className="mb-3 flex flex-wrap gap-1">
				{(["providers", "subagents", "skills"] as const).map((id) => (
					<button
						key={id}
						type="button"
						className={`min-h-11 px-2.5 py-1.5 text-[12px] transition-colors ${
							tab === id ? "border-b-2 border-ink text-ink" : "text-ink-faint hover:text-ink"
						}`}
						onClick={() => setTab(id)}
					>
						<span className="min-[641px]:hidden">{t("settings.layout.modelTabs."+id as "settings.layout.modelTabs.providers"|"settings.layout.modelTabs.subagents"|"settings.layout.modelTabs.skills")}</span><span className="hidden min-[641px]:inline">{t(`settings.models.${id}`)}</span>
					</button>
				))}
			</div>
			{tab === "subagents" ? (
				<SubagentPanel />
			) : tab === "skills" ? (
				<SkillsPanel />
			) : (
				<>
					{error && <p className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-[12px] text-red-600">{error}</p>}
					{loading && providers.length === 0 ? (
						<p className="py-8 text-center text-[13px] text-ink-faint">{t("settings.loading")}</p>
					) : (
						<ProviderList providers={visibleProviders} />
					)}
					<CustomProviderForm />
					<LoginDialog />
				</>
			)}
		</div>
	);
}

function ProviderList({ providers }: { providers: ProviderInfo[] }) {
	const t = useT();
	if (providers.length === 0) {
		return (
			<p className="py-4 text-center text-[13px] text-ink-faint">{t("settings.providers.noneConfigured")}</p>
		);
	}
	const groups = new Map<string, ProviderInfo[]>();
	for (const provider of providers) {
		const key = provider.managed ? `managed:${provider.name || provider.id}` : `id:${provider.id}`;
		const group = groups.get(key);
		if (group) group.push(provider);
		else groups.set(key, [provider]);
	}

	return (
		<ul className="divide-y divide-border">
			{Array.from(groups.entries()).map(([key, group]) => {
				const first = group[0];
				if (!first) return null;
				return group.length > 1 ? (
					<ManagedProviderGroupRow key={key} providers={group} />
				) : (
					<ProviderRow key={first.id} provider={first} />
				);
			})}
		</ul>
	);
}
