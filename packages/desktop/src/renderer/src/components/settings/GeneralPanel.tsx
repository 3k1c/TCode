import type { ContextManagerMode } from "@tcode/shared";
import { useEffect, useState, type ReactNode } from "react";
import { ChevronRightIcon } from "../icons";
import { useThemeStore } from "../../stores/theme";
import { getPi } from "../../api";
import type { LanguageMode } from "../../i18n";
import { useI18nStore, useT } from "../../i18n";
import { useSettingsStore } from "../../stores/settings";
import { pushToast } from "../../stores/toasts";
import { useUiPreferencesStore } from "../../stores/ui-preferences";
import { Switch } from "../ui/Switch";
import { AppearancePanel } from "./AppearancePanel";
import { WebAccessPanel } from "./WebAccessPanel";
import { WebPushControls } from "./WebPushControls";

const CONTEXT_MANAGER_MODES: ContextManagerMode[] = ["evaporation", "off"];

const LANGUAGE_MODES: LanguageMode[] = ["zh", "en", "chat-en"];

type Section = "basics" | "uiPlugins" | "web" | "advanced";
function SectionRow({title, detail, open, onClick, children}: {title:string;detail?:string;open:boolean;onClick:()=>void;children:ReactNode}) {
 return <div className="border-b border-border"><button type="button" aria-expanded={open} className="flex min-h-12 w-full items-center gap-3 py-2 text-left text-[14px] text-ink" onClick={onClick}><span className="flex-1">{title}</span>{detail && !open && <span className="text-right text-xs text-ink-dim">{detail}</span>}<ChevronRightIcon size={16} className={open?"rotate-90 text-ink-dim":"text-ink-dim"}/></button>{open && <div className="pb-4 pt-2">{children}</div>}</div>;
}

export function GeneralPanel() {
	const [section, setSection] = useState<Section | null>(null);

	const tabHint = useSettingsStore((s) => s.generalTabHint);
	useEffect(() => {
		if (!tabHint) return;
		if (["basics","uiPlugins","web","advanced"].includes(tabHint)) setSection(tabHint as Section);
		useSettingsStore.getState().setGeneralTabHint(null);
	}, [tabHint]);
	const t = useT();
	const theme = useThemeStore((s)=>s.mode);
	const webStatus = useSettingsStore((s)=>s.webAccessStatus);
	const refreshWeb = useSettingsStore((s)=>s.refreshWebAccessStatus);
	useEffect(()=>{if(import.meta.env.VITE_TCODE_HEADLESS) void refreshWeb();},[refreshWeb]);
	const deviceAuth = import.meta.env.VITE_TCODE_HEADLESS && webStatus && !webStatus.token;
	const toggle = (id:Section)=>setSection(old=>old===id?null:id);
	const language = useI18nStore((s) => s.language);
	const setLanguage = useI18nStore((s) => s.setLanguage);
	const contextManagerMode = useSettingsStore((s) => s.contextManagerMode);
	const setContextManagerMode = useSettingsStore((s) => s.setContextManagerMode);
	const channelWatchEnabled = useSettingsStore((s) => s.channelWatchEnabled);
	const setChannelWatchEnabled = useSettingsStore((s) => s.setChannelWatchEnabled);
	const browserControl = useUiPreferencesStore((s) => s.browserControl);
	const setBrowserControl = useUiPreferencesStore((s) => s.setBrowserControl);
	const taskNotifyEnabled = useUiPreferencesStore((s) => s.taskNotifyEnabled);
	const setTaskNotifyEnabled = useUiPreferencesStore((s) => s.setTaskNotifyEnabled);
 return <div className="flex min-w-0 flex-col gap-5" data-general-settings="">
   <h1 className="sr-only min-[641px]:not-sr-only min-[641px]:text-xl min-[641px]:font-semibold text-ink">{t("settings.tabGeneral")}</h1>
   <section aria-label={t("settings.layout.interface")}><h2 className="mb-1 text-xs font-medium text-ink-dim">{t("settings.layout.interface")}</h2>
     <div className="flex min-h-12 items-center gap-2 border-b border-border py-2"><label htmlFor="general-language" className="flex-1 text-[14px] text-ink">{t("settings.language")}</label><select id="general-language" value={language} onChange={e=>setLanguage(e.target.value as LanguageMode)} className="min-h-11 max-w-[70%] rounded-lg border border-border bg-surface px-2 text-base text-ink min-[641px]:text-sm">{LANGUAGE_MODES.map(m=><option key={m} value={m}>{t("lang."+m as "lang.zh"|"lang.en"|"lang.chat-en")}</option>)}</select></div>
     <SectionRow title={t("settings.appearance.tabBasics")} detail={theme==="light"?t("settings.themeLight"):theme==="dark"?t("settings.themeDark"):t("settings.themeSystem")} open={section==="basics"} onClick={()=>toggle("basics")}><AppearancePanel tab="basics"/></SectionRow>
   </section>
   <section aria-label={t("settings.taskNotify")} className="flex flex-col gap-2"><h2 className="text-xs font-medium text-ink-dim">{t("settings.layout.notifications")}</h2>
					<div>
						<div className="flex items-center justify-between gap-4">
							<h3 className="text-[14px] font-medium text-ink">{t("settings.taskNotify")}</h3>
							{!import.meta.env.VITE_TCODE_HEADLESS && <Switch checked={taskNotifyEnabled} onCheckedChange={setTaskNotifyEnabled} />}
						</div>
                        {import.meta.env.VITE_TCODE_HEADLESS ? <WebPushControls /> : <>
						<p className="mt-0.5 text-[12px] leading-relaxed text-ink-faint">
							{t("settings.taskNotifyHint")}
						</p>
						<button
							type="button"
							className="mt-1 rounded-md text-[11px] text-ink-dim transition-colors hover:text-ink hover:underline"
							onClick={() => {
								void getPi()
									.notifyTest()
									.then((result) =>
										pushToast(
											result.shown ? "info" : "warning",
											result.shown ? "toast.notifyTestSent" : "toast.notifyTestUnavailable",
										),
									)
									.catch(() => pushToast("warning", "toast.notifyTestUnavailable"));
							}}
						>
							{t("settings.taskNotifyTest")}
						</button>
                        </>}
					</div>

   </section>
   <section aria-label={t("settings.layout.security")}><h2 className="mb-1 text-xs font-medium text-ink-dim">{t("settings.layout.security")}</h2>
     {deviceAuth && <a href="/devices" onClick={()=>{try{sessionStorage.setItem("tcode-device-page-theme",useThemeStore.getState().resolved);}catch{}}} data-device-settings="" className="flex min-h-12 items-center gap-3 border-b border-border py-2 text-[14px] text-ink no-underline hover:bg-hover"><span className="flex-1">{t("settings.layout.devices")}</span><ChevronRightIcon size={16} className="text-ink-dim"/></a>}
     <SectionRow title={t("settings.category.web")} open={section==="web"} onClick={()=>toggle("web")}><WebAccessPanel hideDeviceLink={!!deviceAuth}/></SectionRow>
   </section>
   <section aria-label={t("settings.layout.advanced")}><h2 className="mb-1 text-xs font-medium text-ink-dim">{t("settings.layout.advanced")}</h2>
     <SectionRow title={t("settings.appearance.tabUiPlugins")} open={section==="uiPlugins"} onClick={()=>toggle("uiPlugins")}><AppearancePanel tab="uiPlugins"/></SectionRow>
     <SectionRow title={t("settings.layout.advancedOptions")} open={section==="advanced"} onClick={()=>toggle("advanced")}><div className="flex flex-col gap-5">
					<div>
						<div className="flex flex-wrap items-center justify-between gap-2">
							<h3 className="text-[13px] font-medium text-ink">{t("settings.contextManager")}</h3>
							<div className="flex gap-2">
								{CONTEXT_MANAGER_MODES.map((mode) => (
									<button
										key={mode}
										type="button"
										disabled={contextManagerMode === null}
										className={`min-h-11 rounded-lg border px-3 py-1.5 text-[13px] transition-colors disabled:opacity-50 ${
											contextManagerMode === mode
												? "border-ink bg-ink text-on-ink"
												: "border-border text-ink-2 hover:border-border-strong hover:bg-hover"
										}`}
										onClick={() => void setContextManagerMode(mode)}
									>
										{t(`settings.contextManagerMode.${mode}`)}
									</button>
								))}
							</div>
						</div>
						<p className="mt-0.5 text-[11px] leading-relaxed text-ink-faint">
							{contextManagerMode ? t(`settings.contextManagerHint.${contextManagerMode}`) : ""}
						</p>
					</div>

					<div>
						<div className="flex items-center justify-between gap-4">
							<h3 className="text-[13px] font-medium text-ink">{t("settings.channelWatch")}</h3>
							<Switch
								checked={channelWatchEnabled === true}
								disabled={channelWatchEnabled === null}
								onCheckedChange={(enabled) => {
									if (enabled) pushToast("info", "toast.channelWatchNewSession");
									void setChannelWatchEnabled(enabled);
								}}
							/>
						</div>
						<p className="mt-0.5 text-[11px] leading-relaxed text-ink-faint">
							{t("settings.channelWatchHint")}
						</p>
					</div>

					<div>
						<div className="flex items-center justify-between gap-4">
							<h3 className="text-[13px] font-medium text-ink">{t("settings.browserControl")}</h3>
							<Switch checked={browserControl} onCheckedChange={setBrowserControl} />
						</div>
						<p className="mt-0.5 text-[11px] leading-relaxed text-ink-faint">
							{t("settings.browserControlHint")}
						</p>
					</div>

     </div></SectionRow>
   </section>
 </div>;
}
