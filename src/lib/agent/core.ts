import type {
	AgentAction,
	AgentPlanItem,
	AgentToolName,
	AgentToolObservation,
	AgentTraceStep
} from "./types";

export const AGENT_MAX_STEPS = 6;
export const AGENT_TOOL_TIMEOUT_MS = 20000;
export const AGENT_MAX_TOOL_CONTEXT_CHARS = 20000;

export const AGENT_TOOLS: {
	name: AgentToolName;
	description: string;
	parameters: Record<string, string>;
}[] = [
	{
		name: "current_time",
		description: "Get the user's current local date, time, and timezone.",
		parameters: {}
	},
	{
		name: "weather_lookup",
		description:
			"Look up current weather and today's forecast for a city or place. Use this before web_search for weather, temperature, rain, wind, or forecast questions.",
		parameters: {
			location: "City or place name, for example: 广西贵港市, 北京, Shanghai.",
			date: "Optional date hint such as today or tomorrow. Defaults to today."
		}
	},
	{
		name: "web_search",
		description:
			"Run a real-time public web search with recent-first ranking and source URLs. Use for current facts, news, prices, schedules, or claims that need verification.",
		parameters: {
			query: "Search query, 2 or more characters.",
			freshness: 'Optional recency window: "day", "week", or "month". Defaults to "day" for current information.'
		}
	},
	{
		name: "fetch_url",
		description: "Fetch readable text from a public http/https URL.",
		parameters: { url: "Public URL to fetch." }
	},
	{
		name: "query_knowledge_base",
		description: "Search the selected knowledge base for relevant snippets.",
		parameters: { query: "Question or search query for the knowledge base." }
	},
	{
		name: "uploaded_file_context",
		description: "Read parsed text from files uploaded with this user message.",
		parameters: { filename: "Optional filename to focus on." }
	},
	{
		name: "update_plan",
		description:
			"Create or update a short task plan / todo list for the current request. Use it for multi-step tasks and keep statuses accurate.",
		parameters: {
			items: 'Array of {"content": string, "status": "pending" | "in_progress" | "completed"} objects.'
		}
	},
	{
		name: "list_files",
		description:
			"List files and folders inside the sandboxed Agent workspace. Relative paths only; paths cannot leave the workspace.",
		parameters: {
			path: "Optional relative directory path inside the workspace. Defaults to the workspace root.",
			recursive: "Optional boolean. Set true to list nested files."
		}
	},
	{
		name: "read_file",
		description:
			"Read a text file from the sandboxed Agent workspace, optionally limited to a line range.",
		parameters: {
			path: "Relative file path inside the workspace.",
			start_line: "Optional 1-based first line to read.",
			end_line: "Optional 1-based last line to read."
		}
	},
	{
		name: "search_files",
		description:
			"Search file names and text contents inside the sandboxed Agent workspace for a keyword.",
		parameters: {
			query: "Keyword or text to search for (1-100 characters).",
			path: "Optional relative directory to limit the search."
		}
	},
	{
		name: "write_file",
		description:
			"Create or overwrite a text file inside the sandboxed Agent workspace. Requires user approval when configured.",
		parameters: {
			path: "Relative file path inside the workspace.",
			content: "Complete UTF-8 text content to write."
		}
	},
	{
		name: "edit_file",
		description:
			"Replace the first exact occurrence of old_text with new_text in a workspace file. Requires user approval when configured.",
		parameters: {
			path: "Relative file path inside the workspace.",
			old_text: "Exact existing text to replace.",
			new_text: "Replacement text."
		}
	},
	{
		name: "run_command",
		description:
			"Run an allowlisted executable inside the sandboxed workspace directory. No shell syntax, pipes, or redirection. Requires user approval and server-side enablement.",
		parameters: {
			command: "Executable name from the allowlist: node, git, python, python3, py, rg.",
			args: "Optional array of string arguments."
		}
	}
];

const LEGACY_DEFAULT_TOOLS = new Set<AgentToolName>([
	"current_time",
	"weather_lookup",
	"web_search",
	"fetch_url",
	"query_knowledge_base",
	"uploaded_file_context"
]);

const TOOL_NAMES = new Set(AGENT_TOOLS.map((tool) => tool.name));

export function isAgentToolName(value: unknown): value is AgentToolName {
	return typeof value === "string" && TOOL_NAMES.has(value as AgentToolName);
}

export function isWeatherQuery(value: string) {
	return /天气|气温|温度|下雨|降雨|降水|刮风|风力|预报|weather|temperature|forecast|rain|wind/i.test(
		value
	);
}

function stripCodeFence(value: string) {
	const trimmed = value.trim();
	const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
	return fenced ? fenced[1].trim() : trimmed;
}

function extractJsonObject(value: string) {
	const stripped = stripCodeFence(value);
	const first = stripped.indexOf("{");
	const last = stripped.lastIndexOf("}");
	if (first === -1 || last === -1 || last <= first) return stripped;
	return stripped.slice(first, last + 1);
}

export function parseAgentAction(raw: string): AgentAction {
	const parsed = JSON.parse(extractJsonObject(raw));
	if (!parsed || typeof parsed !== "object") {
		throw new Error("Agent action must be a JSON object");
	}

	if (parsed.action === "final_answer") {
		if (typeof parsed.answer !== "string" || !parsed.answer.trim()) {
			throw new Error("final_answer requires a non-empty answer");
		}
		return { action: "final_answer", answer: parsed.answer.trim() };
	}

	if (parsed.action === "tool_call") {
		if (!isAgentToolName(parsed.tool)) {
			throw new Error(`Unknown agent tool: ${String(parsed.tool ?? "")}`);
		}
		const args =
			parsed.arguments && typeof parsed.arguments === "object" && !Array.isArray(parsed.arguments)
				? (parsed.arguments as Record<string, unknown>)
				: {};
		return {
			action: "tool_call",
			tool: parsed.tool,
			arguments: args,
			reason: typeof parsed.reason === "string" ? parsed.reason.trim() : undefined
		};
	}

	throw new Error("Agent action must be tool_call or final_answer");
}

export function compactToolContext(
	observations: AgentToolObservation[],
	limit = AGENT_MAX_TOOL_CONTEXT_CHARS
) {
	const chunks = observations.map((observation, index) => {
		const sourceText = observation.sources
			.map((source) => source.url || source.filename || source.title)
			.filter(Boolean)
			.join(", ");
		return [
			`[${index + 1}] tool=${observation.toolName}`,
			`summary=${observation.summary}`,
			sourceText ? `sources=${sourceText}` : "",
			`content=${observation.content}`
		]
			.filter(Boolean)
			.join("\n");
	});

	let remaining = limit;
	const selected: string[] = [];
	for (const chunk of chunks) {
		if (remaining <= 0) break;
		selected.push(chunk.slice(0, remaining));
		remaining -= chunk.length;
	}
	return selected.join("\n\n---\n\n");
}

export function buildAgentDecisionPrompt(options: {
	userPrompt: string;
	observations: AgentToolObservation[];
	hasKnowledgeBase: boolean;
	hasUploadedFiles: boolean;
	parseError?: string;
	allowedTools?: AgentToolName[];
	askTools?: AgentToolName[];
	plan?: AgentPlanItem[];
}) {
	const allowedSet = options.allowedTools ? new Set(options.allowedTools) : null;
	const askSet = new Set<AgentToolName>(options.askTools ?? []);
	const availableTools = AGENT_TOOLS.filter((tool) => {
		if (allowedSet) return allowedSet.has(tool.name);
		if (!LEGACY_DEFAULT_TOOLS.has(tool.name)) return false;
		if (tool.name === "query_knowledge_base") return options.hasKnowledgeBase;
		if (tool.name === "uploaded_file_context") return options.hasUploadedFiles;
		return true;
	});
	const tools = availableTools
		.map((tool) => {
			const approval = askSet.has(tool.name) ? " (requires user approval before execution)" : "";
			return `- ${tool.name}: ${tool.description} Parameters: ${JSON.stringify(
				tool.parameters
			)}${approval}`;
		})
		.join("\n");
	const observations = options.observations.length
		? compactToolContext(options.observations, 8000)
		: "No tool observations yet.";
	const parseHint = options.parseError
		? `\nPrevious JSON parse/validation error: ${options.parseError}\nReturn valid JSON only.`
		: "";
	const planHint = options.plan?.length
		? `\n\nCurrent task plan:\n${options.plan
				.map((item, index) => `${index + 1}. [${item.status}] ${item.content}`)
				.join("\n")}`
		: "";

	return `You are an information-gathering agent inside a Chinese emotional support chat app.
Use tools only when they will materially improve factuality, source coverage, current-time accuracy, or use the selected knowledge/file context.
Do not invent sources. Do not call unavailable tools. Prefer finishing when enough information is available.
If a knowledge base is available, query_knowledge_base before public web tools. Use web_search only when the knowledge base has no relevant information or is insufficient for the user's question.
If the user asks for current time/date/today/relative dates and the knowledge base does not answer it, call current_time before answering.
For recent or time-sensitive public information, call web_search with the narrowest useful freshness window and prefer sources that include a published time.
For weather, temperature, rain, wind, or forecast questions, call weather_lookup before web_search.
If a tool result is missing, stale, contradictory, or too weak to answer reliably, call another read-only tool or refine the query before producing the final answer.
For multi-step tasks, use update_plan to track progress and keep it updated as work advances.
Workspace tools only operate inside the user's sandboxed Agent workspace. Always use relative paths. Never claim a file or command result succeeded unless the tool observation says so.
Tools marked "requires user approval" may be rejected by the user. If rejected, respect the decision and continue without retrying the same call.
Never use run_command for destructive actions; pass the executable and arguments separately and never use shell syntax.

Available tools:
${tools}${planHint}

User request:
${options.userPrompt}

Tool observations:
${observations}

Return exactly one JSON object, with no Markdown:
Tool call:
{"action":"tool_call","tool":"web_search","arguments":{"query":"...","freshness":"day"},"reason":"..."}
Final answer:
{"action":"final_answer","answer":"..."}
For final_answer, the "answer" string itself is shown to the user as Markdown:
- Start with a direct conclusion.
- List the key evidence when tools were used.
- Include source links, filenames, or titles from tool observations when available.
- If sources are missing, weak, or contradictory, say so explicitly.
- Never invent facts that are absent from the tool observations.
- Write in the user's language and keep a warm, supportive tone.
${parseHint}`;
}

export function buildAgentFinalPrompt(userPrompt: string, observations: AgentToolObservation[]) {
	const context = compactToolContext(observations);
	return `请基于用户问题和已获得的工具信息，输出整理好的 Markdown 答案。
要求：
- 先给出直接结论。
- 再列出关键依据。
- 最后列出来源；如果来源不足，请明确说明。
- 不要编造工具结果中没有的信息。

用户问题：
${userPrompt}

工具信息：
${context || "没有可用工具信息，请基于已知信息回答并说明信息不足。"}`;
}

export function createTraceStep(input: Omit<AgentTraceStep, "id" | "createdAt">): AgentTraceStep {
	return {
		...input,
		id:
			typeof crypto !== "undefined" && "randomUUID" in crypto
				? crypto.randomUUID()
				: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
		createdAt: new Date().toISOString()
	};
}
