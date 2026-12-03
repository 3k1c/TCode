import { useEffect, useState } from "react";
import { getPi } from "../../api";
import { useT } from "../../i18n";
import { useSessionsStore } from "../../stores/sessions";

export function WorkspacePanel() {
	const t = useT();
	const cwd = useSessionsStore((s) => s.cwd);
	const [folders, setFolders] = useState<string[]>([]);
	const [path, setPath] = useState("");
	const [busy, setBusy] = useState(false);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	useEffect(() => {
		let cancelled = false;
		setFolders([]);
		setPath("");
		setError("");
		setLoading(true);
		if (cwd) void getPi().getWorkspaceFolders({ cwd }).then(
			(roots) => { if (!cancelled) { setFolders(roots); setLoading(false); } },
			(err) => { if (!cancelled) { setError(String(err)); setLoading(false); } },
		);
		return () => { cancelled = true; };
	}, [cwd]);
	const mutate = async (folder: string, add: boolean) => {
		if (!cwd || busy || !folder.trim()) return;
		setBusy(true);
		setError("");
		try {
			const roots = await (add ? getPi().addWorkspaceFolder({ cwd, folder: folder.trim() })
				: getPi().removeWorkspaceFolder({ cwd, folder }));
			if (useSessionsStore.getState().cwd === cwd) {
				setFolders(roots);
				if (add) setPath("");
			}
		} catch (err) { setError(err instanceof Error ? err.message : String(err)); }
		finally { setBusy(false); }
	};
	return (
		<section className="flex flex-col gap-4 py-2">
			<h2 className="text-base font-semibold text-ink">{t("settings.workspace.title")}</h2>
			<p className="text-[13px] text-ink-dim">{t("settings.workspace.description")}</p>
			{!cwd ? <p>{t("settings.workspace.noProject")}</p> : <>
				<div className="rounded-lg border border-border p-3">
					<h3 className="text-xs font-medium text-ink-dim">{t("settings.workspace.primary")}</h3>
					<p className="mt-1 break-all text-sm text-ink">{cwd}</p>
				</div>
				<h3 className="text-sm font-medium text-ink">{t("settings.workspace.extra")}</h3>
				{loading ? <p className="text-sm text-ink-dim">{t("settings.workspace.loading")}</p>
					: folders.length === 0 ? <p className="text-sm text-ink-dim">{t("settings.workspace.empty")}</p>
					: folders.map((folder) => <div key={folder} className="flex items-center gap-2 rounded-lg border border-border p-3">
						<span className="min-w-0 flex-1 break-all text-sm">{folder}</span>
						<button type="button" disabled={busy} className="rounded-md border border-border px-2 py-1 text-xs disabled:opacity-50" onClick={() => void mutate(folder, false)}>{t("settings.workspace.remove")}</button>
					</div>)}
				<form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); void mutate(path, true); }}>
					<input className="min-w-[180px] flex-1 rounded-lg border border-border bg-surface px-3 py-2 text-sm" aria-label={t("settings.workspace.path")} placeholder={t("settings.workspace.path")} value={path} onChange={(event) => setPath(event.target.value)} disabled={busy || loading} />
					<button type="submit" disabled={busy || loading || !path.trim()} className="rounded-lg bg-ink px-3 py-2 text-sm text-on-ink disabled:opacity-50">{t("settings.workspace.add")}</button>
				</form>
			</>}
			{error && <p role="alert" className="break-all text-sm text-red-500">{error}</p>}
		</section>
	);
}
