import { getToken } from "$lib/client/http";
import type {
	AgentPlanItem,
	AgentToolCallAction,
	AgentToolContext,
	AgentToolObservation,
	AgentSource
} from "$lib/agent/types";
import { AGENT_TOOL_TIMEOUT_MS } from "$lib/agent/core";
import { datetimeNow, localDateString } from "$lib/utils";
import { findProvider, isLocalOpenAIModel } from "$lib/chat/openai";
import {
	fetchRealtimeTimeContext,
	formatRealtimeTimeContext,
	getUserTimeZone
} from "$lib/chat/time";

function authHeaders() {
	const headers: Record<string, string> = { "Content-Type": "application/json" };
	const token = getToken();
	if (token) headers.Authorization = `Bearer ${token}`;
	return headers;
}

async function fetchJsonWithTimeout(url: string, body: unknown, signal?: AbortSignal) {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), AGENT_TOOL_TIMEOUT_MS);
	const abort = () => controller.abort();
	signal?.addEventListener("abort", abort, { once: true });
	try {
		const res = await fetch(url, {
			method: "POST",
			headers: authHeaders(),
			body: JSON.stringify(body),
			signal: controller.signal
		});
		const data = await res.json().catch(() => ({}));
		if (!res.ok) {
			throw new Error(data.error || data.detail || `HTTP ${res.status}`);
		}
		return data;
	} finally {
		clearTimeout(timeout);
		signal?.removeEventListener("abort", abort);
	}
}

async function getJsonWithTimeout(url: string, signal?: AbortSignal) {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), AGENT_TOOL_TIMEOUT_MS);
	const abort = () => controller.abort();
	signal?.addEventListener("abort", abort, { once: true });
	try {
		const res = await fetch(url, {
			method: "GET",
			headers: authHeaders(),
			signal: controller.signal
		});
		const data = await res.json().catch(() => ({}));
		if (!res.ok) {
			throw new Error(data.error || data.detail || `HTTP ${res.status}`);
		}
		return data;
	} finally {
		clearTimeout(timeout);
		signal?.removeEventListener("abort", abort);
	}
}

const asString = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const asFreshness = (value: unknown) =>
	value === "week" || value === "month" || value === "day" ? value : "day";

const PLAN_STATUSES = new Set(["pending", "in_progress", "completed"]);

function parsePlanItems(value: unknown): AgentPlanItem[] | null {
	if (!Array.isArray(value)) return null;
	const items: AgentPlanItem[] = [];
	for (const item of value.slice(0, 12)) {
		if (typeof item === "string") {
			const content = item.trim().slice(0, 200);
			if (content) items.push({ content, status: "pending" });
			continue;
		}
		if (!item || typeof item !== "object") continue;
		const content =
			typeof (item as any).content === "string" ? (item as any).content.trim().slice(0, 200) : "";
		if (!content) continue;
		const rawStatus = (item as any).status;
		const status = PLAN_STATUSES.has(rawStatus) ? rawStatus : "pending";
		items.push({ content, status: status as AgentPlanItem["status"] });
	}
	return items;
}

async function callWorkspace(
	action: string,
	args: Record<string, unknown>,
	signal?: AbortSignal
) {
	return fetchJsonWithTimeout("/api/agent/workspace", { action, ...args }, signal);
}

function errorObservation(
	toolName: AgentToolObservation["toolName"],
	message: string
): AgentToolObservation {
	return {
		toolName,
		summary: message,
		content: "",
		sources: [],
		error: message
	};
}

export async function executeAgentTool(
	action: AgentToolCallAction,
	context: AgentToolContext
): Promise<AgentToolObservation> {
	try {
		if (action.tool === "current_time") {
			const isThirdPartyProvider = Boolean(
				context.model && !isLocalOpenAIModel(context.model) && findProvider(context.model)
			);
			if (isThirdPartyProvider) {
				const time = await fetchRealtimeTimeContext(context.signal);
				return {
					toolName: action.tool,
					summary: `已通过实时联网查询获取 ${time.timeZone} 当前时间`,
					content: formatRealtimeTimeContext(time),
					sources: [{ title: time.source, url: time.source.includes(".") ? `https://${time.source}` : undefined }]
				};
			}

			const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "local";
			const now = datetimeNow();
			const date = localDateString();
			return {
				toolName: action.tool,
				summary: `当前本地时间是 ${now}（${timeZone}）`,
				content: `当前本地日期：${date}\n当前本地时间：${now}\n时区：${timeZone}`,
				sources: [{ title: `本机系统时间（${getUserTimeZone()}）` }]
			};
		}

		if (action.tool === "web_search") {
			const query = asString(action.arguments?.query) || context.userPrompt;
			const freshness = asFreshness(action.arguments?.freshness);
			if (query.length < 2) {
				return errorObservation(action.tool, "搜索关键词太短");
			}
			const data = await fetchJsonWithTimeout(
				"/api/web-search",
				{
					query,
					freshness,
					engine: context.settings.searchEngine ?? "cn.bing.com",
					customUrl: context.settings.customSearchUrl ?? ""
				},
				context.signal
			);
			const results = Array.isArray(data.results) ? data.results.slice(0, 5) : [];
			const sources: AgentSource[] = results.map((item: any) => ({
				title: String(item.title || item.url || "搜索结果"),
				url: String(item.url || "")
			}));
			const searchedAt = data.searchedAt ? String(data.searchedAt) : "";
			const engine = data.engine ? String(data.engine) : "联网搜索";
			return {
				toolName: action.tool,
				summary: results.length
					? `实时联网搜索找到 ${results.length} 条结果（范围：${freshness}，引擎：${engine}${
							searchedAt ? `，搜索时间：${searchedAt}` : ""
					  }）`
					: "实时联网搜索没有找到结果",
				content: results
					.map(
						(item: any, index: number) =>
							`${index + 1}. ${item.title}\n来源：${item.source || ""}\n发布时间：${
								item.publishedAt || "未标注"
							}\n摘要：${item.snippet || ""}\n链接：${item.url || ""}`
					)
					.join("\n\n"),
				sources
			};
		}

		if (action.tool === "weather_lookup") {
			const location = asString(action.arguments?.location) || context.userPrompt;
			if (location.length < 2) {
				return errorObservation(action.tool, "天气查询地点太短");
			}
			const data = await getJsonWithTimeout(
				`/api/weather?location=${encodeURIComponent(location)}`,
				context.signal
			);
			const sources: AgentSource[] = Array.isArray(data.sources) ? data.sources : [];
			return {
				toolName: action.tool,
				summary: String(data.summary || "已查询天气"),
				content: String(data.content || ""),
				sources
			};
		}

		if (action.tool === "fetch_url") {
			const url = asString(action.arguments?.url);
			if (!/^https?:\/\//i.test(url)) {
				return errorObservation(action.tool, "需要提供公网 http/https URL");
			}
			const data = await fetchJsonWithTimeout("/api/fetch-url", { url }, context.signal);
			const content = String(data.content || "");
			return {
				toolName: action.tool,
				summary: content ? `已读取链接内容（${Math.min(content.length, 8000)} 字符以内）` : "链接没有可读内容",
				content: content.slice(0, 8000),
				sources: [{ title: url, url }]
			};
		}

		if (action.tool === "query_knowledge_base") {
			if (!context.kbId) {
				return errorObservation(action.tool, "当前未选择知识库");
			}
			const query = asString(action.arguments?.query) || context.userPrompt;
			const data = await fetchJsonWithTimeout(
				`/api/knowledge-bases/${context.kbId}/query`,
				{ query, k: 5 },
				context.signal
			);
			const results = Array.isArray(data.results) ? data.results : [];
			return {
				toolName: action.tool,
				summary: results.length ? `检索到 ${results.length} 个知识库片段` : "知识库没有匹配片段",
				content: results
					.map(
						(item: any, index: number) =>
							`片段 ${index + 1}（相关度 ${Math.round(Number(item.score || 0) * 100)}%）：\n${
								item.content || ""
							}`
					)
					.join("\n\n"),
				sources: results.map((_: any, index: number) => ({ title: `知识库片段 ${index + 1}` }))
			};
		}

		if (action.tool === "uploaded_file_context") {
			const filename = asString(action.arguments?.filename).toLowerCase();
			const docs = (context.uploadedFiles || []).filter(
				(file) => !file.type.startsWith("image/") && file.text
			);
			const selected = filename
				? docs.filter((file) => file.name.toLowerCase().includes(filename))
				: docs;
			if (selected.length === 0) {
				return errorObservation(action.tool, "没有可用的已解析上传文件文本");
			}
			return {
				toolName: action.tool,
				summary: `读取了 ${selected.length} 个上传文件的解析文本`,
				content: selected
					.map((file) => `[文件：${file.name}]\n${(file.text || "").slice(0, 8000)}`)
					.join("\n\n"),
				sources: selected.map((file) => ({ title: file.name, filename: file.name }))
			};
		}

		if (action.tool === "update_plan") {
			const plan = parsePlanItems(action.arguments?.items);
			if (!plan || plan.length === 0) {
				return errorObservation(
					action.tool,
					"update_plan 需要 items 数组，至少包含一个任务项"
				);
			}
			const doneCount = plan.filter((item) => item.status === "completed").length;
			const current = plan.find((item) => item.status === "in_progress");
			return {
				toolName: action.tool,
				summary: `任务计划已更新（${doneCount}/${plan.length} 完成${
					current ? `，进行中：${current.content}` : ""
				}）`,
				content: plan
					.map((item, index) => `${index + 1}. [${item.status}] ${item.content}`)
					.join("\n"),
				sources: [],
				plan
			};
		}

		if (action.tool === "list_files") {
			const path = asString(action.arguments?.path);
			const recursive = action.arguments?.recursive === true;
			const data = await callWorkspace("list_files", { path, recursive }, context.signal);
			const entries = Array.isArray(data.entries) ? data.entries : [];
			const label = path || "工作区根目录";
			if (entries.length === 0) {
				return {
					toolName: action.tool,
					summary: `${label} 下没有文件`,
					content: "（空目录）",
					sources: []
				};
			}
			return {
				toolName: action.tool,
				summary: `${label} 下共有 ${entries.length} 项${data.truncated ? "（已截断）" : ""}`,
				content: entries
					.map(
						(entry: any) =>
							`${entry.type === "directory" ? "[目录]" : "[文件]"} ${entry.path}${
								entry.type === "file" ? ` (${entry.size ?? 0} 字节)` : ""
							}`
					)
					.join("\n"),
				sources: []
			};
		}

		if (action.tool === "read_file") {
			const path = asString(action.arguments?.path);
			if (!path) return errorObservation(action.tool, "需要提供工作区内的相对文件路径");
			const data = await callWorkspace(
				"read_file",
				{
					path,
					start_line: action.arguments?.start_line,
					end_line: action.arguments?.end_line
				},
				context.signal
			);
			const content = String(data.content ?? "");
			const filePath = String(data.path || path);
			return {
				toolName: action.tool,
				summary: `已读取 ${filePath}（第 ${data.startLine ?? 1}-${data.endLine ?? "?"} 行，共 ${
					data.totalLines ?? "?"
				} 行）`,
				content: `[文件：${filePath}]\n${content}`,
				sources: [{ title: filePath, filename: filePath }]
			};
		}

		if (action.tool === "search_files") {
			const query = asString(action.arguments?.query);
			if (!query) return errorObservation(action.tool, "需要提供搜索关键词 query");
			const data = await callWorkspace(
				"search_files",
				{ query, path: asString(action.arguments?.path) },
				context.signal
			);
			const matches = Array.isArray(data.matches) ? data.matches : [];
			if (matches.length === 0) {
				return {
					toolName: action.tool,
					summary: `工作区中没有找到「${query}」`,
					content: "没有匹配项",
					sources: []
				};
			}
			return {
				toolName: action.tool,
				summary: `找到 ${matches.length} 处匹配${data.truncated ? "（已截断）" : ""}`,
				content: matches
					.map((match: any) => `${match.path}${match.line ? `:${match.line}` : ""}: ${match.text ?? ""}`)
					.join("\n"),
				sources: []
			};
		}

		if (action.tool === "write_file") {
			const path = asString(action.arguments?.path);
			if (!path) return errorObservation(action.tool, "需要提供工作区内的相对文件路径");
			const content =
				typeof action.arguments?.content === "string" ? action.arguments.content : "";
			const data = await callWorkspace("write_file", { path, content }, context.signal);
			const filePath = String(data.path || path);
			return {
				toolName: action.tool,
				summary: `已写入文件 ${filePath}（${data.bytes ?? content.length} 字节）`,
				content: `已写入 ${filePath}`,
				sources: [{ title: filePath, filename: filePath }]
			};
		}

		if (action.tool === "edit_file") {
			const path = asString(action.arguments?.path);
			const oldText =
				typeof action.arguments?.old_text === "string" ? action.arguments.old_text : "";
			const newText =
				typeof action.arguments?.new_text === "string" ? action.arguments.new_text : "";
			if (!path || !oldText) {
				return errorObservation(action.tool, "edit_file 需要 path 和非空的 old_text");
			}
			const data = await callWorkspace(
				"edit_file",
				{ path, old_text: oldText, new_text: newText },
				context.signal
			);
			const filePath = String(data.path || path);
			return {
				toolName: action.tool,
				summary: `已编辑文件 ${filePath}（替换 ${data.replacements ?? 1} 处）`,
				content: `已在 ${filePath} 中替换文本`,
				sources: [{ title: filePath, filename: filePath }]
			};
		}

		if (action.tool === "run_command") {
			if (context.commandsEnabled !== true) {
				return errorObservation(action.tool, "服务端未开启命令执行工具");
			}
			const command = asString(action.arguments?.command);
			if (!command) return errorObservation(action.tool, "需要提供 command");
			const rawArgs = Array.isArray(action.arguments?.args) ? action.arguments!.args : [];
			const args = rawArgs.slice(0, 50).map((item) => String(item));
			const data = await callWorkspace("run_command", { command, args }, context.signal);
			const stdout = String(data.stdout ?? "");
			const stderr = String(data.stderr ?? "");
			const exitCode = typeof data.exitCode === "number" ? data.exitCode : -1;
			const content =
				[stdout, stderr ? `[stderr]\n${stderr}` : ""].filter(Boolean).join("\n") || "（无输出）";
			const failed = Boolean(data.timedOut) || exitCode !== 0;
			return {
				toolName: action.tool,
				summary: data.timedOut
					? `命令执行超时：${command}`
					: `命令已执行：${command}（退出码 ${exitCode}）`,
				content,
				sources: [],
				error: failed ? (data.timedOut ? "命令执行超时" : `命令退出码 ${exitCode}`) : undefined
			};
		}

		return errorObservation(action.tool, "未知工具");
	} catch (error: any) {
		if (context.signal?.aborted) {
			throw new DOMException("Agent stopped", "AbortError");
		}
		const message = error?.name === "AbortError" ? "工具调用超时" : error.message || "工具调用失败";
		return errorObservation(action.tool, message);
	}
}
