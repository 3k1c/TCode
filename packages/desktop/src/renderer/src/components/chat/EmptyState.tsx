import { useEffect } from "react";
import { useProjectsStore } from "../../stores/projects";
import { Composer } from "../composer/Composer";
import { ProjectBranchPicker } from "../session/ProjectBranchPicker";
import { EmptyPrompt } from "./EmptyPrompt";

export function EmptyState() {
	const load = useProjectsStore((s) => s.load);

	useEffect(() => {
		void load();
	}, [load]);

	return (
		<div className="flex h-full min-h-0 flex-col items-center justify-center gap-5 overflow-y-auto px-3 pb-[5vh] sm:gap-8 sm:px-8 sm:pb-[8vh]">
			<EmptyPrompt />
			<Composer centered />
			<ProjectBranchPicker />
		</div>
	);
}
