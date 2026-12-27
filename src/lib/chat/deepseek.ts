export type DeepSeekReasoningEffort = "low" | "high" | "max";

export interface DeepSeekSettings {
	deepseekThinking?: boolean;
	deepseekReasoningEffort?: DeepSeekReasoningEffort | string;
	deepseekWebSearch?: boolean;
	deepseekReadUrl?: boolean;
}

export interface DeepSeekProviderLike {
	baseUrl?: string;
	name?: string;
}

export type DeepSeekServerToolName = "deepseek_web_search" | "deepseek_read_url";

export interface DeepSeekServerToolDeclaration {
	type: DeepSeekServerToolName;
}

export function isDeepSeekProvider(provider: DeepSeekProviderLike | null | undefined): boolean {
	if (!provider) return false;
	if (typeof provider.baseUrl === "string" && provider.baseUrl.trim()) {
		try {
			const host = new URL(provider.baseUrl).hostname.toLowerCase();
			if (host === "deepseek.com" || host.endsWith(".deepseek.com")) return true;
		} catch {
			/* invalid URL falls back to name matching */
		}
	}
	return typeof provider.name === "string" && provider.name.toLowerCase().includes("deepseek");
}

export function normalizeDeepSeekEffort(value: unknown): DeepSeekReasoningEffort {
	if (typeof value !== "string") return "high";
	const normalized = value.trim().toLowerCase();
	if (normalized === "low" || normalized === "minimal") return "low";
	if (normalized === "max" || normalized === "ultra") return "max";
	return "high";
}

export function isDeepSeekThinkingEnabled(settings?: DeepSeekSettings | null): boolean {
	return settings?.deepseekThinking !== false;
}

export function buildDeepSeekTools(
	settings?: DeepSeekSettings | null
): DeepSeekServerToolDeclaration[] {
	const tools: DeepSeekServerToolDeclaration[] = [];
	if (settings?.deepseekWebSearch !== false) tools.push({ type: "deepseek_web_search" });
	if (settings?.deepseekReadUrl !== false) tools.push({ type: "deepseek_read_url" });
	return tools;
}

export function hasDeepSeekServerTools(settings?: DeepSeekSettings | null): boolean {
	return buildDeepSeekTools(settings).length > 0;
}

export function buildDeepSeekRequestExtras(
	settings?: DeepSeekSettings | null
): Record<string, unknown> {
	const thinkingEnabled = isDeepSeekThinkingEnabled(settings);
	const extras: Record<string, unknown> = {
		thinking: { type: thinkingEnabled ? "enabled" : "disabled" },
		stream_options: { include_usage: true }
	};
	if (thinkingEnabled) {
		extras.reasoning_effort = normalizeDeepSeekEffort(settings?.deepseekReasoningEffort);
	}
	const tools = buildDeepSeekTools(settings);
	if (tools.length > 0) extras.tools = tools;
	return extras;
}

export function buildDeepSeekTitleExtras(): Record<string, unknown> {
	return { thinking: { type: "disabled" } };
}

export function isDeepSeekVisionModel(
	modelId: string,
	modelMeta?: { input_modalities?: string[] } | null
): boolean {
	if (Array.isArray(modelMeta?.input_modalities)) {
		return modelMeta!.input_modalities!.includes("image");
	}
	const id = modelId.toLowerCase();
	if (id.startsWith("deepseek-v4-pro") || id.startsWith("deepseek-reasoner")) return false;
	return id === "deepseek-flash" || id.startsWith("deepseek-v4-flash");
}

export interface DeepSeekSource {
	title?: string;
	url?: string;
	snippet?: string;
	site_name?: string;
	published_at?: string;
}

export interface DeepSeekToolView {
	id?: string;
	step?: number;
	type?: string;
	kind?: string;
	actionType?: string;
	status?: string;
	queries?: string[];
	url?: string;
	page?: { url?: string; title?: string; published_at?: string | null };
	sources?: DeepSeekSource[];
	error?: string;
}

export interface DeepSeekCitation {
	title: string;
	url: string;
}

export interface DeepSeekUsageSummary {
	prompt_tokens?: number;
	completion_tokens?: number;
	total_tokens?: number;
	cache_hit_tokens?: number;
	cache_miss_tokens?: number;
	reasoning_tokens?: number;
	search_requests?: number;
	fetch_requests?: number;
}

function finiteNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function pickString(value: unknown): string | undefined {
	return typeof value === "string" && value ? value : undefined;
}

function mergeToolView(base: DeepSeekToolView, patch: DeepSeekToolView): DeepSeekToolView {
	const next: DeepSeekToolView = { ...base };
	for (const [key, value] of Object.entries(patch)) {
		if (value !== undefined) (next as Record<string, unknown>)[key] = value;
	}
	return next;
}

function toToolView(call: any, step?: number): DeepSeekToolView | null {
	if (!call || typeof call !== "object") return null;
	const action = call.action && typeof call.action === "object" ? call.action : {};
	const queries = Array.isArray(action.queries)
		? action.queries.filter((query: unknown): query is string => typeof query === "string" && query !== "")
		: undefined;
	const sources = Array.isArray(call.sources)
		? call.sources
				.filter((source: any) => source && typeof source === "object")
				.map((source: any) => ({
					title: pickString(source.title),
					url: pickString(source.url),
					snippet: pickString(source.snippet),
					site_name: pickString(source.site_name),
					published_at: pickString(source.published_at)
				}))
		: undefined;
	const page =
		call.page && typeof call.page === "object"
			? {
					url: pickString(call.page.url),
					title: pickString(call.page.title),
					published_at:
						typeof call.page.published_at === "string" || call.page.published_at === null
							? call.page.published_at
							: undefined
			  }
			: undefined;
	const errorCode =
		call.error && typeof call.error === "object"
			? pickString(call.error.code) || "failed"
			: typeof call.error === "string"
			? call.error
			: undefined;

	return {
		id: pickString(call.id),
		step,
		type: pickString(call.type),
		kind: pickString(call.kind),
		actionType: pickString(action.type),
		status: pickString(call.status),
		queries: queries && queries.length > 0 ? queries : undefined,
		url: pickString(call.page?.url) || pickString(action.url),
		page,
		sources: sources && sources.length > 0 ? sources : undefined,
		error: errorCode
	};
}

export function upsertDeepSeekToolEvent(
	tools: DeepSeekToolView[],
	event: any
): DeepSeekToolView[] {
	if (!event || typeof event !== "object") return tools;
	if (event.type !== "call_started" && event.type !== "call_completed") return tools;
	const view = toToolView(event.call, typeof event.step === "number" ? event.step : undefined);
	if (!view) return tools;

	if (event.type === "call_started") {
		if (!view.status || view.status === "pending") view.status = "running";
	}
	const list = [...tools];
	const index = view.id ? list.findIndex((item) => item.id && item.id === view.id) : -1;
	if (index >= 0) {
		const existing = list[index];
		const merged = mergeToolView(existing, view);
		if (event.type === "call_started" && existing.status === "completed") merged.status = "completed";
		list[index] = merged;
	} else {
		list.push(view);
	}
	return list;
}

export function normalizeServerToolCalls(steps: unknown): DeepSeekToolView[] {
	const tools: DeepSeekToolView[] = [];
	if (!Array.isArray(steps)) return tools;
	for (const step of steps) {
		if (!step || typeof step !== "object") continue;
		const calls = Array.isArray((step as any).calls) ? (step as any).calls : [];
		const stepIndex = typeof (step as any).index === "number" ? (step as any).index : undefined;
		for (const call of calls) {
			const view = toToolView(call, stepIndex);
			if (view) tools.push(view);
		}
	}
	return tools;
}

export function mergeServerToolCalls(
	current: DeepSeekToolView[],
	steps: unknown
): DeepSeekToolView[] {
	const finalTools = normalizeServerToolCalls(steps);
	if (finalTools.length === 0) return current;
	const previousById = new Map<string, DeepSeekToolView>();
	for (const item of current) {
		if (item.id) previousById.set(item.id, item);
	}
	return finalTools.map((item) => {
		const previous = item.id ? previousById.get(item.id) : undefined;
		return previous ? mergeToolView(previous, item) : item;
	});
}

export function extractCitations(annotations: unknown): DeepSeekCitation[] {
	if (!Array.isArray(annotations)) return [];
	const byUrl = new Map<string, DeepSeekCitation>();
	for (const annotation of annotations) {
		if (!annotation || typeof annotation !== "object") continue;
		const payload = (annotation as any).url_citation || annotation;
		const url = pickString(payload?.url);
		if (!url || byUrl.has(url)) continue;
		const title = pickString(payload?.title) || url;
		byUrl.set(url, { url, title });
	}
	return Array.from(byUrl.values());
}

export function mergeCitations(
	current: DeepSeekCitation[],
	incoming: DeepSeekCitation[]
): DeepSeekCitation[] {
	const byUrl = new Map<string, DeepSeekCitation>();
	for (const citation of [...current, ...incoming]) {
		if (!citation?.url) continue;
		byUrl.set(citation.url, { url: citation.url, title: citation.title || citation.url });
	}
	return Array.from(byUrl.values());
}

export function summarizeDeepSeekUsage(usage: any): DeepSeekUsageSummary | null {
	if (!usage || typeof usage !== "object") return null;
	const promptTokens = finiteNumber(usage.prompt_tokens);
	const completionTokens = finiteNumber(usage.completion_tokens);
	if (promptTokens === undefined && completionTokens === undefined) return null;
	const cacheHit = finiteNumber(
		usage.prompt_cache_hit_tokens ?? usage.prompt_tokens_details?.cached_tokens
	);
	const serverToolUse = usage.server_tool_use && typeof usage.server_tool_use === "object"
		? usage.server_tool_use
		: {};
	const summary: DeepSeekUsageSummary = {
		prompt_tokens: promptTokens,
		completion_tokens: completionTokens,
		total_tokens: finiteNumber(usage.total_tokens),
		cache_hit_tokens: cacheHit,
		cache_miss_tokens: finiteNumber(usage.prompt_cache_miss_tokens),
		reasoning_tokens: finiteNumber(usage.completion_tokens_details?.reasoning_tokens),
		search_requests: finiteNumber(serverToolUse.tool_search),
		fetch_requests: finiteNumber(serverToolUse.tool_fetch)
	};
	for (const key of Object.keys(summary) as (keyof DeepSeekUsageSummary)[]) {
		if (summary[key] === undefined) delete summary[key];
	}
	return summary;
}

export function describeDeepSeekTool(tool: DeepSeekToolView | null | undefined): string {
	if (!tool) return "服务端工具";
	const kind = tool.kind || "";
	if (kind === "read_link" || tool.type === "deepseek_read_url") return "阅读链接";
	if (kind.includes("image_search")) return "图片搜索";
	if (kind.includes("deep_search")) return "深度思考搜索";
	if (kind === "search" || tool.type === "deepseek_web_search") return "联网搜索";
	return "服务端工具";
}
