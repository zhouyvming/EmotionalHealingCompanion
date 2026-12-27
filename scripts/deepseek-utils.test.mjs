import assert from "node:assert/strict";
import test from "node:test";

const {
	isDeepSeekProvider,
	normalizeDeepSeekEffort,
	buildDeepSeekTools,
	buildDeepSeekRequestExtras,
	buildDeepSeekTitleExtras,
	isDeepSeekVisionModel,
	upsertDeepSeekToolEvent,
	normalizeServerToolCalls,
	mergeServerToolCalls,
	extractCitations,
	mergeCitations,
	summarizeDeepSeekUsage,
	describeDeepSeekTool
} = await import("../src/lib/chat/deepseek.ts");

test("isDeepSeekProvider detects official hosts and provider names", () => {
	assert.equal(isDeepSeekProvider({ baseUrl: "https://api.deepseek.com/v1", name: "Custom" }), true);
	assert.equal(isDeepSeekProvider({ baseUrl: "https://proxy.deepseek.com/v1" }), true);
	assert.equal(isDeepSeekProvider({ baseUrl: "https://example.com/v1", name: "DeepSeek" }), true);
	assert.equal(isDeepSeekProvider({ baseUrl: "https://api.openai.com/v1", name: "OpenAI" }), false);
	assert.equal(isDeepSeekProvider(null), false);
});

test("normalizeDeepSeekEffort maps aliases to low/high/max", () => {
	assert.equal(normalizeDeepSeekEffort("minimal"), "low");
	assert.equal(normalizeDeepSeekEffort("low"), "low");
	assert.equal(normalizeDeepSeekEffort("medium"), "high");
	assert.equal(normalizeDeepSeekEffort("xhigh"), "high");
	assert.equal(normalizeDeepSeekEffort("max"), "max");
	assert.equal(normalizeDeepSeekEffort("ultra"), "max");
	assert.equal(normalizeDeepSeekEffort(undefined), "high");
});

test("buildDeepSeekTools respects individual tool toggles", () => {
	assert.deepEqual(buildDeepSeekTools({}), [
		{ type: "deepseek_web_search" },
		{ type: "deepseek_read_url" }
	]);
	assert.deepEqual(buildDeepSeekTools({ deepseekWebSearch: false }), [{ type: "deepseek_read_url" }]);
	assert.deepEqual(buildDeepSeekTools({ deepseekReadUrl: false, deepseekWebSearch: false }), []);
});

test("buildDeepSeekRequestExtras enables thinking by default and sends tools", () => {
	const extras = buildDeepSeekRequestExtras({});
	assert.deepEqual(extras.thinking, { type: "enabled" });
	assert.equal(extras.reasoning_effort, "high");
	assert.deepEqual(extras.stream_options, { include_usage: true });
	assert.equal(extras.tools.length, 2);
});

test("buildDeepSeekRequestExtras omits reasoning_effort and tools when disabled", () => {
	const extras = buildDeepSeekRequestExtras({
		deepseekThinking: false,
		deepseekReasoningEffort: "max",
		deepseekWebSearch: false,
		deepseekReadUrl: false
	});
	assert.deepEqual(extras.thinking, { type: "disabled" });
	assert.equal(extras.reasoning_effort, undefined);
	assert.equal(extras.tools, undefined);
	assert.deepEqual(buildDeepSeekTitleExtras(), { thinking: { type: "disabled" } });
});

test("isDeepSeekVisionModel uses metadata first and only enables flash otherwise", () => {
	assert.equal(isDeepSeekVisionModel("deepseek-flash"), true);
	assert.equal(isDeepSeekVisionModel("deepseek-v4-pro"), false);
	assert.equal(isDeepSeekVisionModel("deepseek-v4-pro", { input_modalities: ["text", "image"] }), true);
	assert.equal(isDeepSeekVisionModel("deepseek-flash", { input_modalities: ["text"] }), false);
});

test("stream server tool events merge into a readable tool view", () => {
	let tools = upsertDeepSeekToolEvent([], {
		type: "call_started",
		step: 0,
		call: {
			id: "srv_1",
			type: "deepseek_web_search",
			kind: "search",
			action: { type: "search", queries: ["DeepSeek V4.1"] }
		}
	});
	assert.equal(tools.length, 1);
	assert.equal(tools[0].status, "running");
	assert.deepEqual(tools[0].queries, ["DeepSeek V4.1"]);

	tools = upsertDeepSeekToolEvent(tools, {
		type: "call_completed",
		step: 0,
		call: {
			id: "srv_1",
			status: "completed",
			sources: [{ title: "News", url: "https://example.com/news", snippet: "summary" }]
		}
	});
	assert.equal(tools.length, 1);
	assert.equal(tools[0].status, "completed");
	assert.deepEqual(tools[0].queries, ["DeepSeek V4.1"]);
	assert.equal(tools[0].sources[0].url, "https://example.com/news");
});

test("final server_tool_calls normalize and keep signatures untouched by view", () => {
	const raw = [
		{
			index: 0,
			calls: [
				{
					id: "srv_2",
					type: "deepseek_read_url",
					kind: "read_link",
					action: { type: "read_link", url: "https://example.com" },
					status: "completed",
					page: { url: "https://example.com", title: "Example" },
					signature: "secret-signature"
				}
			]
		}
	];
	const normalized = normalizeServerToolCalls(raw);
	assert.equal(normalized.length, 1);
	assert.equal(describeDeepSeekTool(normalized[0]), "阅读链接");
	assert.equal(normalized[0].page.title, "Example");
	assert.equal("signature" in normalized[0], false);

	const merged = mergeServerToolCalls(
		[
			{
				id: "srv_2",
				type: "deepseek_read_url",
				kind: "read_link",
				status: "running",
				queries: undefined
			}
		],
		raw
	);
	assert.equal(merged[0].status, "completed");
	assert.equal(merged[0].url, "https://example.com");
});

test("citations dedupe by URL and accept url_citation annotations", () => {
	const extracted = extractCitations([
		{
			type: "url_citation",
			url_citation: { url: "https://a.example.com", title: "A", start_index: 0, end_index: 3 }
		},
		{ url_citation: { url: "https://a.example.com", title: "A again" } },
		{ url_citation: { url: "https://b.example.com" } }
	]);
	assert.deepEqual(extracted, [
		{ url: "https://a.example.com", title: "A" },
		{ url: "https://b.example.com", title: "https://b.example.com" }
	]);
	const merged = mergeCitations([{ url: "https://a.example.com", title: "Old" }], extracted);
	assert.deepEqual(merged, [
		{ url: "https://a.example.com", title: "A" },
		{ url: "https://b.example.com", title: "https://b.example.com" }
	]);
});

test("summarizeDeepSeekUsage extracts cache, reasoning and tool counts", () => {
	const summary = summarizeDeepSeekUsage({
		prompt_tokens: 1200,
		completion_tokens: 300,
		total_tokens: 1500,
		prompt_cache_hit_tokens: 900,
		prompt_cache_miss_tokens: 300,
		completion_tokens_details: { reasoning_tokens: 180 },
		server_tool_use: { tool_search: 1, tool_fetch: 2, tool_image_search: 0 }
	});
	assert.deepEqual(summary, {
		prompt_tokens: 1200,
		completion_tokens: 300,
		total_tokens: 1500,
		cache_hit_tokens: 900,
		cache_miss_tokens: 300,
		reasoning_tokens: 180,
		search_requests: 1,
		fetch_requests: 2
	});
	assert.equal(summarizeDeepSeekUsage(null), null);
	assert.equal(describeDeepSeekTool({ kind: "deep_search" }), "深度思考搜索");
	assert.equal(describeDeepSeekTool({ kind: "image_search" }), "图片搜索");
});
