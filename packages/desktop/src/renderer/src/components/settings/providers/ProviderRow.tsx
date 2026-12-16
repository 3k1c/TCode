import type { ProviderInfo } from "@tcode/shared";
import { useState } from "react";
import { useT } from "../../../i18n";
import { useProviderLoginStore } from "../../../stores/provider-login";
import { useSettingsStore } from "../../../stores/settings";
import { EditIcon, ExpandArrowIcon, LoginIcon, TestIcon, TrashIcon } from "../../icons";
import { Button } from "../../ui/Button";
import { Switch } from "../../ui/Switch";
import { Tooltip } from "../../ui/Tooltip";
import { BuiltinProviderEditForm } from "./BuiltinProviderEditForm";
import { CustomProviderEditForm } from "./CustomProviderForm";

const EMPTY_MODEL_IDS: string[] = [];

export function IconAction({
	label,
	align,
	danger,
	disabled,
	onClick,
	children,
}: {
	label: string;

	align?: "center" | "end";
	danger?: boolean;
	disabled?: boolean;
	onClick: () => void;
	children: React.ReactNode;
}) {
	return (
		<Tooltip label={label} align={align}>
			<button
				type="button"
				aria-label={label}
				disabled={disabled}
				className={`flex h-11 w-11 shrink-0 min-[641px]:h-7 min-[641px]:w-7 items-center justify-center rounded-lg transition-colors disabled:opacity-40 ${
					danger
						? "text-ink-dim hover:bg-red-50 hover:text-red-600"
						: "text-ink-dim hover:bg-hover hover:text-ink"
				}`}
				onClick={onClick}
			>
				{children}
			</button>
		</Tooltip>
	);
}

export function ProviderRow({ provider }: { provider: ProviderInfo }) {
	const t = useT();
	const removeCredential = useSettingsStore((s) => s.removeCredential);
	const removeCustom = useSettingsStore((s) => s.removeCustom);
	const test = useSettingsStore((s) => s.test);
	const startLogin = useProviderLoginStore((s) => s.startProviderLogin);
	const loginActive = useProviderLoginStore((s) => s.login !== null);
	const testResult = useSettingsStore((s) => s.testResults[provider.id]);
	const hiddenModelIds = useSettingsStore((s) => s.modelPrefs?.hiddenModels[provider.id] ?? EMPTY_MODEL_IDS);
	const setModelHidden = useSettingsStore((s) => s.setModelHidden);
	const setModelsHidden = useSettingsStore((s) => s.setModelsHidden);

	const hiddenCount = provider.models.filter((m) => hiddenModelIds.includes(m.id)).length;
	const allVisible = hiddenCount === 0;
	const allHidden = hiddenCount > 0 && hiddenCount === provider.models.length;
	const mixed = !allVisible && !allHidden;

	const fullEdit =
		provider.custom && (!provider.overridesBuiltin || (provider.customModels?.length ?? 0) > 0);
	const [editing, setEditing] = useState(false);
	const [modelsOpen, setModelsOpen] = useState(false);

	return (
		<li className="py-2.5">
			<div className="flex flex-wrap items-center gap-1">
				<div className="min-w-0 flex-1 basis-full min-[641px]:basis-auto">
					<div className="flex items-center gap-1.5">
						<span className="truncate text-[14px] font-medium text-ink">{provider.name}</span>
						{provider.managed ? (
							<span className="rounded bg-hover px-1.5 py-0.5 text-[10px] text-ink-dim">
								{t("settings.providers.managed")}
							</span>
						) : provider.overridesBuiltin ? (
							<span className="rounded bg-hover px-1.5 py-0.5 text-[10px] text-ink-dim">
								{t("settings.providers.overrideBuiltin")}
							</span>
						) : provider.custom ? (
							<span className="rounded bg-hover px-1.5 py-0.5 text-[10px] text-ink-dim">
								{t("settings.providers.custom")}
							</span>
						) : null}
					</div>
					<div className="mt-0.5 flex items-center gap-1 text-[11px] text-ink-faint">
						{provider.overridesBuiltin && provider.baseUrl && (
							<span className="mr-1 max-w-[220px] truncate text-[10px] text-ink-dim" title={provider.baseUrl}>
								→ {provider.baseUrl}
							</span>
						)}
						{provider.configured ? (
							<button
								type="button"
								className="flex min-h-11 items-center gap-1 rounded hover:text-ink min-[641px]:min-h-0"
								onClick={() => setModelsOpen((open) => !open)}
								aria-expanded={modelsOpen}
							>
								{t("settings.providers.modelCount", { count: provider.models.length })}
								<ExpandArrowIcon className={`transition-transform ${modelsOpen ? "rotate-90" : ""}`} />
							</button>
						) : (
							<span>{t("settings.providers.modelCount", { count: provider.models.length })}</span>
						)}
						{provider.configured && provider.authLabel && !provider.managed ? ` · ${provider.authLabel}` : ""}
					</div>
				</div>
				<span
					className={`mr-1 shrink-0 rounded-full px-2 py-0.5 text-[11px] ${
						provider.configured ? "bg-emerald-50 text-emerald-600" : "bg-hover text-ink-faint"
					}`}
				>
					{provider.configured ? t("settings.providers.configured") : t("settings.providers.unconfigured")}
				</span>
				{provider.configured && (
					<IconAction
						label={t("settings.providers.test")}
						disabled={testResult === "testing"}
						onClick={() => void test(provider.id)}
					>
						{testResult === "testing" ? (
							<span className="h-3 w-3 animate-spin rounded-full border-[1.5px] border-current border-t-transparent" />
						) : (
							<TestIcon />
						)}
					</IconAction>
				)}

				{!provider.custom && (provider.oauth || provider.apiKeyLogin) &&
					(provider.id === "openai" && !provider.configured && provider.oauth ? (
						<Button
							variant="primary"
							size="sm"
							className="min-h-11 shrink-0 whitespace-nowrap min-[641px]:min-h-0"
							disabled={loginActive}
							onClick={() => void startLogin(provider)}
						>
							OpenAI OAuth
						</Button>
					) : (
						<IconAction
							label={
								provider.oauth
									? (provider.oauth.loginLabel ?? t("settings.providers.login"))
									: t("settings.providers.loginApiKey")
							}
							disabled={loginActive}
							onClick={() => void startLogin(provider)}
						>
							<LoginIcon />
						</IconAction>
					))}
				{!provider.managed && (
					<IconAction
						label={fullEdit ? t("settings.providers.editCustom") : t("settings.providers.builtinEdit")}
						onClick={() => setEditing((v) => !v)}
					>
						<EditIcon />
					</IconAction>
				)}
				{provider.custom ? (
					<IconAction label={t("common.delete")} danger onClick={() => void removeCustom(provider.id)}>
						<TrashIcon />
					</IconAction>
				) : (
					provider.configured &&
					provider.authSource === "stored" && (
						<IconAction
							label={t("settings.providers.removeCredential")}
							danger
							onClick={() => void removeCredential(provider.id)}
						>
							<TrashIcon />
						</IconAction>
					)
				)}

				<Tooltip
					label={
						allHidden
							? t("settings.providers.showAllModels", { name: provider.name })
							: t("settings.providers.hideAllModels", { name: provider.name })
					}
					align="end"
				>
					<Switch
						checked={allVisible}
						indeterminate={mixed}
						disabled={provider.models.length === 0}
						onCheckedChange={() =>
							void setModelsHidden(
								provider.id,
								provider.models.map((m) => m.id),
								!allHidden,
							)
						}
						aria-label={
							allHidden
								? t("settings.providers.showAllModels", { name: provider.name })
								: t("settings.providers.hideAllModels", { name: provider.name })
						}
					/>
				</Tooltip>
			</div>
			{testResult && testResult !== "testing" && (
				<p
					className={`mt-1.5 rounded-lg px-2.5 py-1.5 text-[11px] ${
						testResult.ok ? "bg-emerald-50 text-emerald-600" : "bg-red-50 text-red-600"
					}`}
				>
					{testResult.ok
						? t("settings.providers.testOk", { modelId: testResult.modelId ?? "" })
						: t("settings.providers.testFailed", { error: testResult.error ?? "" })}
				</p>
			)}
			{provider.configured && modelsOpen && provider.models.length > 0 && (
				<div className="mt-2 rounded-lg bg-hover/60 px-2.5 py-2">
					<p className="mb-1 text-[10px] font-medium text-ink-faint">
						{t("settings.providers.modelVisibility")}
					</p>
					<ul className="space-y-0.5">
						{provider.models.map((model) => {
							const visible = !hiddenModelIds.includes(model.id);
							return (
								<li key={model.id}>
									<div className="flex items-center gap-2 rounded px-1 py-1 text-[11px] text-ink-dim hover:bg-hover">
										<span className="min-w-0 flex-1 truncate">{model.name}</span>
										<Switch
											checked={visible}
											onCheckedChange={(nextVisible) =>
												void setModelHidden(provider.id, model.id, !nextVisible)
											}
										/>
									</div>
								</li>
							);
						})}
					</ul>
				</div>
			)}
			{editing && (
				<div className="mt-2">
					{fullEdit ? (
						<CustomProviderEditForm provider={provider} onDone={() => setEditing(false)} />
					) : (
						<BuiltinProviderEditForm provider={provider} onDone={() => setEditing(false)} />
					)}
				</div>
			)}
		</li>
	);
}
