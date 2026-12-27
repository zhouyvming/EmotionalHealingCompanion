import toast from "svelte-french-toast";
import type { Writable } from "svelte/store";
import { datetimeNow } from "$lib/utils";
import { buildSystemPrompt, compressContext } from "$lib/chat/prompts";
import {
	fetchRealtimeTimeContext,
	formatRealtimeTimeContext,
	isCurrentTimeQuery
} from "$lib/chat/time";
import {
	buildDeepSeekRequestExtras,
	buildDeepSeekTools,
	buildDeepSeekTitleExtras,
	extractCitations,
	isDeepSeekProvider,
	isDeepSeekVisionModel,
	mergeCitations,
	mergeServerToolCalls,
	summarizeDeepSeekUsage,
	upsertDeepSeekToolEvent
} from "$lib/chat/deepseek";
import { getToken } from "$lib/client/http";
import type { ChatHistory, ChatMessage, ChatSettings } from "$lib/types/chat";
import {
	LOCAL_OPENAI_API_BASE_URL,
	LOCAL_OPENAI_MODEL_PREFIX,
	LOCAL_OPENAI_PROVIDER_ID,
	LOCAL_OPENAI_PROVIDER_NAME
} from "$lib/constants";

export interface ProviderModelInfo {
	id: string;
	name: string;
	context_window?: number;
	max_output_tokens?: number;
	input_modalities?: string[];
	output_modalities?: string[];
	effort?: { supported_levels?: string[]; default_level?: string };
}

export interface ProviderBalanceInfo {
	currency: string;
	total_balance: string;
	granted_balance: string;
	topped_up_balance: string;
}

export interface ProviderBalance {
	is_available: boolean;
	balance_infos: ProviderBalanceInfo[];
}

export interface ApiProvider {
	id: string;
	name: string;
	baseUrl: string;
	apiKey?: string;
	hasApiKey?: boolean;
	models: ProviderModelInfo[];
}

export function isLocalOpenAIModel(modelName: string) {
	return modelName.startsWith(LOCAL_OPENAI_MODEL_PREFIX);
}

export function getLocalOpenAIModelId(modelName: string) {
	return modelName.startsWith(LOCAL_OPENAI_MODEL_PREFIX)
		? modelName.slice(LOCAL_OPENAI_MODEL_PREFIX.length)
		: modelName;
}

export function getLocalOpenAIProvider(settings: ChatSettings): ApiProvider {
	return {
		id: LOCAL_OPENAI_PROVIDER_ID,
		name:
			typeof settings.localOpenAIName === "string" && settings.localOpenAIName
				? settings.localOpenAIName
				: LOCAL_OPENAI_PROVIDER_NAME,
		baseUrl:
			typeof settings.localOpenAIBaseUrl === "string" && settings.localOpenAIBaseUrl
				? settings.localOpenAIBaseUrl
				: LOCAL_OPENAI_API_BASE_URL,
		apiKey: typeof settings.localOpenAIApiKey === "string" ? settings.localOpenAIApiKey : undefined,
		models: []
	};
}

type OpenAIContent =
	| string
	| ({ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } })[];

interface OpenAIMessage {
	role: string;
	content: OpenAIContent;
}

interface ChatContext {
	messages: ChatMessage[];
	history: ChatHistory;
	stopRef: { value: boolean };
	abortRef: { value: AbortController | null };
	autoScroll: boolean;
	selectedModels: string[];
	settings: ChatSettings;
	db: any;
	chats: Writable<any[]>;
	chatId: string;
	title: string;
	notifyUpdate: () => void;
	kbId?: string;
	getKbId?: () => string;
	abortRefs?: AbortController[];
}

function buildSavedChatOptions(settings: ChatSettings, kbId: string | undefined) {
	const { kbId: _savedKbId, chatMode: _savedChatMode, ...modelOptions } =
		(settings.options as Record<string, unknown> | undefined) ?? {};
	return {
		temperature: settings.temperature ?? undefined,
		top_p: settings.top_p ?? undefined,
		max_tokens: settings.max_tokens ?? undefined,
		kbId: kbId || undefined,
		chatMode: "chat",
		...modelOptions
	};
}

function getAuthHeaders() {
	const token = getToken();
	const headers: Record<string, string> = { "Content-Type": "application/json" };
	if (token) headers.Authorization = `Bearer ${token}`;
	return headers;
}

export function describeApiError(error: unknown) {
	if (error instanceof Error) {
		if (error.name === "AbortError") return "API 请求超时，请稍后重试";
		if (/登录已过期|未登录/.test(error.message)) return "登录已过期，请重新登录";
		if (/402|余额不足|insufficient balance/i.test(error.message))
			return "DeepSeek 账户余额不足，请充值后重试";
		if (/Content Exists Risk|content_filter|refusal/i.test(error.message))
			return "内容触发安全审核，暂无法回答";
		if (/401|invalid.*api.?key|authentication fails|unauthorized/i.test(error.message))
			return "API Key 无效或已过期，请检查提供商配置";
		if (/403/.test(error.message)) return "API 提供商或模型无权限访问";
		if (/404/.test(error.message)) return "API 提供商、模型或接口不存在";
		if (/422/.test(error.message)) return "请求参数不被上游 API 接受";
		if (/429|rate/i.test(error.message)) return "API 调用过于频繁，请稍后重试";
		if (/5\d\d|timeout|超时/i.test(error.message)) return "上游 API 暂时不可用，请稍后重试";
		return error.message || "未知错误";
	}
	return "未知错误";
}

function isVisionModel(model: string, modelInfo?: ProviderModelInfo | null) {
	const name = model.toLowerCase();
	if (name.startsWith("deepseek")) return isDeepSeekVisionModel(model, modelInfo);
	if (Array.isArray(modelInfo?.input_modalities)) {
		return modelInfo!.input_modalities!.includes("image");
	}
	return (
		name.includes("vision") ||
		name.includes("vl") ||
		name.includes("gpt-4o") ||
		name.includes("gemini") ||
		name.includes("qwen-vl")
	);
}

function contentLength(content: OpenAIContent) {
	if (typeof content === "string") return content.length;
	return content.reduce((sum, part) => sum + (part.type === "text" ? part.text.length : 0), 0);
}

export function getProviders(): ApiProvider[] {
	try {
		return JSON.parse(localStorage.getItem("apiProviders") ?? "[]");
	} catch {
		return [];
	}
}

export function findProvider(modelName: string): ApiProvider | null {
	if (!modelName || isLocalOpenAIModel(modelName)) return null;
	const providers = getProviders().filter((p) => p && typeof p.name === "string");
	const slashIndex = modelName.indexOf("/");

	if (slashIndex > 0) {
		const prefix = modelName.slice(0, slashIndex);
		const byFullName = providers.find((p) => p.name && modelName.startsWith(`${p.name}/`));
		const byPrefix =
			byFullName ??
			providers.find((p) => p.name.toLowerCase() === prefix.toLowerCase());
		if (byPrefix) return byPrefix;
	}

	const suffix = slashIndex > 0 ? modelName.slice(slashIndex + 1) : modelName;
	return (
		providers.find((p) =>
			(p.models ?? []).some(
				(m) => m.id === modelName || (slashIndex > 0 && m.id === suffix)
			)
		) ?? null
	);
}

export function getProviderModelId(modelName: string, provider?: ApiProvider | null): string {
	if (provider?.name && modelName.startsWith(`${provider.name}/`)) {
		return modelName.slice(provider.name.length + 1);
	}
	const slashIndex = modelName.indexOf("/");
	return slashIndex > 0 ? modelName.slice(slashIndex + 1) : modelName;
}

export function getAllThirdPartyModels(): { name: string; provider: string }[] {
	return getProviders().flatMap((p) => p.models.map((m) => ({ name: m.id, provider: p.name })));
}

export function getThirdPartyModels(): any[] {
	try {
		return getProviders().flatMap((p) =>
			p.models.map((m) => ({
				name: `${p.name}/${m.id}`,
				details: { family: p.name, parameter_size: "API", quantization_level: "" },
				size: 0,
				source: "third-party"
			}))
		);
	} catch {
		return [];
	}
}

export async function fetchModels(providerId: string): Promise<string[]> {
	const models = await fetchProviderModelDetails(providerId);
	return models.map((model) => model.id);
}

const EXCLUDED_MODEL_PREFIXES = ["dall-e", "whisper", "tts"];

export async function fetchProviderModelDetails(providerId: string): Promise<ProviderModelInfo[]> {
	const res = await fetch("/api/openai-compatible/models", {
		method: "POST",
		headers: getAuthHeaders(),
		body: JSON.stringify({ providerId })
	});
	if (!res.ok) {
		const err = await res.json().catch(() => ({}));
		throw new Error(err.error?.message || err.error || `HTTP ${res.status}`);
	}
	const data = await res.json();
	const rows: any[] = Array.isArray(data.data) ? data.data : [];
	return rows
		.filter((row) => {
			const id = String(row?.id ?? "");
			return id && !EXCLUDED_MODEL_PREFIXES.some((prefix) => id.startsWith(prefix));
		})
		.map((row) => {
			const id = String(row.id);
			const model: ProviderModelInfo = {
				id,
				name: typeof row.name === "string" && row.name.trim() ? row.name.trim() : id
			};
			if (typeof row.context_window === "number") model.context_window = row.context_window;
			if (typeof row.max_output_tokens === "number")
				model.max_output_tokens = row.max_output_tokens;
			if (Array.isArray(row.input_modalities))
				model.input_modalities = row.input_modalities.filter(
					(item: unknown) => typeof item === "string"
				);
			if (Array.isArray(row.output_modalities))
				model.output_modalities = row.output_modalities.filter(
					(item: unknown) => typeof item === "string"
				);
			if (row.effort && typeof row.effort === "object") {
				const levels = Array.isArray(row.effort.supported_levels)
					? row.effort.supported_levels.filter((item: unknown) => typeof item === "string")
					: [];
				const effort: ProviderModelInfo["effort"] = { supported_levels: levels };
				if (typeof row.effort.default_level === "string")
					effort.default_level = row.effort.default_level;
				model.effort = effort;
			}
			return model;
		});
}

export async function fetchProviderBalance(providerId: string): Promise<ProviderBalance> {
	const res = await fetch("/api/openai-compatible/balance", {
		method: "POST",
		headers: getAuthHeaders(),
		body: JSON.stringify({ providerId })
	});
	const data = await res.json().catch(() => ({}));
	if (!res.ok) {
		throw new Error(data.error?.message || data.error || `HTTP ${res.status}`);
	}
	return {
		is_available: Boolean(data.is_available),
		balance_infos: Array.isArray(data.balance_infos) ? data.balance_infos : []
	};
}

export async function fetchLocalOpenAIModels(baseUrl: string, apiKey?: string): Promise<string[]> {
	const res = await fetch("/api/local-openai/models", {
		method: "POST",
		headers: getAuthHeaders(),
		body: JSON.stringify({ baseUrl, apiKey })
	});
	if (!res.ok) {
		const err = await res.json().catch(() => ({}));
		throw new Error(err.error?.message || err.error || `HTTP ${res.status}`);
	}
	const data = await res.json();
	return (data.data ?? [])
		.map((m: any) => m.id)
		.filter(
			(id: string) => !id.startsWith("dall-e") && !id.startsWith("whisper") && !id.startsWith("tts")
		);
}

export async function sendPromptOpenAI(
	provider: ApiProvider,
	model: string,
	userPrompt: string,
	parentId: string | null,
	_chatId: string,
	ctx: ChatContext,
	onTitleSet: (t: string) => void,
	titleGuard: { generated: boolean } = { generated: false },
	getMessages: () => ChatMessage[] = () => ctx.messages,
	getAutoScroll: () => boolean = () => ctx.autoScroll,
	getTitle: () => string = () => ctx.title,
	preparedResponseId?: string
) {
	const { settings, db, history, selectedModels, notifyUpdate } = ctx;
	const uuid = await import("uuid");
	const { tick } = await import("svelte");

	const responseMessageId = preparedResponseId || uuid.v4();
	const responseMessage: any =
		preparedResponseId && history.messages[preparedResponseId]
			? history.messages[preparedResponseId]
			: {
					parentId,
					id: responseMessageId,
					childrenIds: [],
					role: "assistant",
					content: "",
					model: `${provider.name}/${model}`,
					timestamp: datetimeNow()
			  };

	responseMessage.model = `${provider.name}/${model}`;
	history.messages[responseMessageId] = responseMessage;
	history.currentId = responseMessageId;
	if (!preparedResponseId && parentId !== null) {
		history.messages[parentId].childrenIds = [
			...history.messages[parentId].childrenIds,
			responseMessageId
		];
	}
	notifyUpdate();
	await tick();
	window.scrollTo({ top: document.body.scrollHeight });

	let effectiveUserPrompt = userPrompt;
	const isLocalProvider = provider.id === LOCAL_OPENAI_PROVIDER_ID;
	const hasKnowledgeBaseContext = userPrompt.includes("以下是从知识库中检索到");
	if (!isLocalProvider && !hasKnowledgeBaseContext && isCurrentTimeQuery(userPrompt)) {
		try {
			const timeContext = await fetchRealtimeTimeContext();
			effectiveUserPrompt = `${userPrompt}\n\n${formatRealtimeTimeContext(timeContext)}\n\n请优先基于上述实时联网时间查询结果回答，不要使用模型内置知识猜测当前时间。`;
		} catch (error: any) {
			effectiveUserPrompt = `${userPrompt}\n\n[实时联网时间查询失败：${
				error?.message || "未知错误"
			}] 请明确说明当前无法可靠获取实时联网时间。`;
		}
	}

	const modelInfo = provider.models?.find((item) => item.id === model);
	const supportsImages = isVisionModel(model, modelInfo);
	const deepseek = isDeepSeekProvider(provider);
	const deepseekTools = deepseek ? buildDeepSeekTools(settings) : [];
	const sendReasoningHistory = deepseek && deepseekTools.length > 0;
	let apiMessages: any[] = getMessages()
		.filter((msg: any) => msg.id !== responseMessageId)
		.map((msg: any) => {
			const contentText =
				msg.id === parentId && msg.role === "user" ? effectiveUserPrompt : msg.content;
			const extra: Record<string, unknown> = {};
			if (deepseek && msg.role === "assistant") {
				if (sendReasoningHistory) {
					extra.reasoning_content = typeof msg.reasoning === "string" ? msg.reasoning : "";
				}
				if (Array.isArray(msg.serverToolCalls) && msg.serverToolCalls.length > 0) {
					extra.server_tool_calls = msg.serverToolCalls;
				}
			}
			if (msg.images?.length) {
				if (supportsImages) {
					return {
						role: msg.role,
						content: [
							{ type: "text", text: contentText },
							...msg.images.map((img: string) => ({
								type: "image_url" as const,
								image_url: { url: img.includes(",") ? img : `data:image/jpeg;base64,${img}` }
							}))
						],
						...extra
					};
				}
				return {
					role: msg.role,
					content: `${contentText}\n\n[用户上传了 ${msg.images.length} 张图片，但当前第三方模型可能不支持视觉输入。]`,
					...extra
				};
			}
			return { role: msg.role, content: contentText, ...extra };
		});

	const systemPrompt = buildSystemPrompt(
		settings.systemPrompt,
		settings.emotionSensing,
		isLocalProvider
	);
	const { messages: compressed, truncated } = compressContext(
		apiMessages,
		systemPrompt.length,
		settings.num_ctx ?? 200000,
		(m) => contentLength(m.content)
	);
	if (truncated > 0) {
		apiMessages = compressed;
		apiMessages.unshift({
			role: "system",
			content: `[对话上下文已压缩：早期 ${truncated} 条消息已省略，以下是最近的对话内容]`
		});
	}

	const controller = new AbortController();
	if (!ctx.abortRefs) ctx.abortRefs = [];
	const abortIndex = ctx.abortRefs.length;
	ctx.abortRefs.push(controller);
	const timeout = setTimeout(() => controller.abort(), 300000);

	try {
		const payload: Record<string, any> = {
			model,
			messages: [
				...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
				...apiMessages
			] as any[],
			stream: true,
			temperature: settings.temperature ?? undefined,
			top_p: settings.top_p ?? undefined,
			max_tokens: settings.max_tokens ?? undefined,
			seed: settings.seed ?? undefined,
			stop: settings.stop || undefined
		};
		if (deepseek) {
			Object.assign(payload, buildDeepSeekRequestExtras(settings));
		}
		const res = await fetch(
			isLocalProvider ? "/api/local-openai/chat" : "/api/openai-compatible/chat",
			{
				method: "POST",
				headers: getAuthHeaders(),
				body: JSON.stringify(
					isLocalProvider
						? {
								baseUrl: provider.baseUrl,
								apiKey: provider.apiKey,
								payload
						  }
						: { providerId: provider.id, payload }
				),
				signal: controller.signal
			}
		);

		clearTimeout(timeout);

		if (!res.ok) {
			const err = await res.json().catch(() => ({}));
			throw new Error(err.error?.message || err.error || `HTTP ${res.status}`);
		}

		const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
		let buffer = "";
		let streamFinished = false;
		while (true) {
			const streamTimeout = setTimeout(() => {
				reader.cancel().catch(() => {});
			}, 120000);
			const { value, done } = await reader.read();
			clearTimeout(streamTimeout);
			if (done || ctx.stopRef.value || _chatId !== ctx.chatId) {
				responseMessage.done = true;
				notifyUpdate();
				break;
			}

			buffer += value;
			const lines = buffer.split("\n");
			buffer = lines.pop() || "";

			for (const line of lines) {
				const trimmed = line.trim();
				if (!trimmed || trimmed.startsWith(":") || !trimmed.startsWith("data:")) continue;
				const jsonStr = trimmed.slice(5).trim();
				if (!jsonStr) continue;
				if (jsonStr === "[DONE]") {
					streamFinished = true;
					break;
				}
				let data: any;
				try {
					data = JSON.parse(jsonStr);
				} catch {
					continue;
				}
				if (data?.error) {
					throw new Error(data.error.message || data.error.code || "API 流式响应错误");
				}

				const usageSummary = summarizeDeepSeekUsage(data?.usage);
				if (usageSummary) {
					responseMessage.deepseekUsage = usageSummary;
					notifyUpdate();
				}

				const choice = data.choices?.[0];
				if (!choice) continue;
				const delta = choice.delta ?? {};

				if (typeof delta.reasoning_content === "string" && delta.reasoning_content) {
					responseMessage.reasoning = (responseMessage.reasoning || "") + delta.reasoning_content;
					notifyUpdate();
				}
				if (typeof delta.content === "string" && delta.content) {
					responseMessage.content += delta.content;
					notifyUpdate();
				}
				if (choice.server_tool_event) {
					responseMessage.deepseekTools = upsertDeepSeekToolEvent(
						responseMessage.deepseekTools || [],
						choice.server_tool_event
					);
					notifyUpdate();
				}
				if (Array.isArray(delta.server_tool_calls) && delta.server_tool_calls.length > 0) {
					responseMessage.serverToolCalls = delta.server_tool_calls;
					responseMessage.deepseekTools = mergeServerToolCalls(
						responseMessage.deepseekTools || [],
						delta.server_tool_calls
					);
					notifyUpdate();
				}
				if (Array.isArray(delta.annotations) && delta.annotations.length > 0) {
					responseMessage.citations = mergeCitations(
						responseMessage.citations || [],
						extractCitations(delta.annotations)
					);
					notifyUpdate();
				}
				if (choice.finish_reason === "content_filter") {
					responseMessage.error = true;
					if (!responseMessage.content) {
						responseMessage.content = "内容触发 DeepSeek 安全审核，暂无法回答。";
					}
					notifyUpdate();
				}
			}

			if (streamFinished) {
				responseMessage.done = true;
				notifyUpdate();
				break;
			}
			if (getAutoScroll()) {
				window.scrollTo({ top: document.body.scrollHeight });
			}
		}
	} catch (error: any) {
		clearTimeout(timeout);
		if (error.name === "AbortError" && ctx.stopRef.value) {
			responseMessage.done = true;
			notifyUpdate();
		} else {
			const message = describeApiError(error);
			responseMessage.error = true;
			responseMessage.done = true;
			if (!responseMessage.content) {
				responseMessage.content = `API 调用失败：${message}`;
			}
			toast.error(`API 请求失败：${message}`);
			notifyUpdate();
		}
	}

	ctx.stopRef.value = false;
	ctx.abortRefs?.splice(abortIndex, 1);
	await tick();
	if (getAutoScroll()) {
		window.scrollTo({ top: document.body.scrollHeight });
	}

	const curSettings = ctx.settings;
	if (!curSettings.privacyMode) {
		await db.updateChatById(_chatId, {
			title: getTitle() || "New Chat",
			models: selectedModels,
			options: buildSavedChatOptions(curSettings, ctx.getKbId ? ctx.getKbId() : ctx.kbId),
			messages: getMessages(),
			history
		});
	}

	const latestMessages = getMessages();
	const needTitle = latestMessages.length === 2 || !getTitle() || getTitle() === "New Chat";
	if (needTitle && latestMessages.at(1)?.content !== "" && !titleGuard.generated) {
		titleGuard.generated = true;
		if (!curSettings.privacyMode) {
			window.history.replaceState(window.history.state, "", `/chat/${_chatId}`);
			await generateOpenAITitle(provider, model, userPrompt, _chatId, onTitleSet, settings, ctx);
		}
	}
}

async function generateOpenAITitle(
	provider: ApiProvider,
	model: string,
	userPrompt: string,
	_chatId: string,
	onTitleSet: (t: string) => void,
	settings: Record<string, any>,
	ctx: ChatContext
) {
	try {
		if (!(settings.titleAutoGenerate ?? true)) {
			await ctx.db.updateChatById(_chatId, { title: userPrompt.slice(0, 50) });
			onTitleSet(userPrompt.slice(0, 50));
			return;
		}
		try {
			const isLocalProvider = provider.id === LOCAL_OPENAI_PROVIDER_ID;
			const titlePayload: Record<string, any> = {
				model,
				messages: [
					{
						role: "user",
						content: `请根据以下对话内容生成一个简洁的标题（5个词以内）。\n语言规则：检测用户输入语言，标题使用相同语言。只回复标题文本。\n\n用户输入：${userPrompt}`
					}
				],
				max_tokens: 20,
				temperature: 0.3
			};
			if (isDeepSeekProvider(provider)) {
				// 标题只需要短文本，关闭思考模式避免推理消耗 max_tokens 导致标题为空
				Object.assign(titlePayload, buildDeepSeekTitleExtras());
			}
			const res = await fetch(
				isLocalProvider ? "/api/local-openai/chat" : "/api/openai-compatible/chat",
				{
					method: "POST",
					headers: getAuthHeaders(),
					body: JSON.stringify(
						isLocalProvider
							? {
									baseUrl: provider.baseUrl,
									apiKey: provider.apiKey,
									payload: titlePayload
							  }
							: {
									providerId: provider.id,
									payload: titlePayload
							  }
					)
				}
			);
			if (!res.ok) throw new Error();
			const data = await res.json();
			const content = data.choices?.[0]?.message?.content?.trim();
			const newTitle = content ? content.slice(0, 50) : userPrompt.slice(0, 20);
			await ctx.db.updateChatById(_chatId, { title: newTitle });
			onTitleSet(newTitle);
		} catch {
			const fallback = userPrompt.slice(0, 20);
			await ctx.db.updateChatById(_chatId, { title: fallback });
			onTitleSet(fallback);
		}
	} catch (err) {
		console.error("[OpenAI 标题生成] 异常:", err);
		try {
			const fallback = userPrompt.slice(0, 20);
			await ctx.db.updateChatById(_chatId, { title: fallback });
			onTitleSet(fallback);
		} catch (e) {
			console.error("[OpenAI 标题生成] 兜底保存也失败:", e);
		}
	}
}
