export interface ModelReconcileChange {
	from: string;
	to: string;
}

function tokenizeModelId(id: string) {
	return id
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter(Boolean);
}

function pickClosestModel(missing: string, candidates: string[]) {
	const missingId = missing.includes("/") ? missing.slice(missing.indexOf("/") + 1) : missing;
	const missingLower = missingId.toLowerCase();
	const missingTokens = tokenizeModelId(missingId);

	const scored = candidates.map((name, index) => {
		const id = name.includes("/") ? name.slice(name.indexOf("/") + 1).toLowerCase() : name.toLowerCase();
		let score = 0;
		if (id === missingLower) score += 100;
		if (id.includes(missingLower) || missingLower.includes(id)) score += 4;
		for (const token of missingTokens) {
			if (!id.includes(token)) continue;
			score += /\d/.test(token) ? 0.25 : 1;
		}
		return { name, score, index };
	});

	scored.sort((a, b) => b.score - a.score || a.index - b.index);
	return scored[0].name;
}

/**
 * 当已保存的对话仍引用已下线的第三方模型时，自动切换到同一提供商下最接近的可用模型。
 * 本地模型（local/ 前缀或无斜杠的 Ollama 模型）可能只是暂时离线，不做替换。
 */
export function reconcileSelectedModels(
	selectedModels: string[],
	availableModelNames: string[]
): { models: string[]; changed: ModelReconcileChange[] } {
	const available = availableModelNames.filter(Boolean);
	const changed: ModelReconcileChange[] = [];

	const models = selectedModels.map((selected) => {
		if (!selected || available.includes(selected)) return selected;
		if (selected.startsWith("local/") || !selected.includes("/")) return selected;

		const prefix = `${selected.slice(0, selected.indexOf("/"))}/`;
		const sameProvider = available.filter(
			(name) => name.startsWith(prefix) && name !== selected
		);
		const fallback = available.filter((name) => name.includes("/") && name !== selected);
		const candidates = sameProvider.length > 0 ? sameProvider : fallback;
		if (candidates.length === 0) return selected;

		const replacement = pickClosestModel(selected, candidates);
		changed.push({ from: selected, to: replacement });
		return replacement;
	});

	return { models, changed };
}
