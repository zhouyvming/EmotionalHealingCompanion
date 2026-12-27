<script lang="ts">
	import Modal from "../common/Modal.svelte";
	import BrandMark from "../common/BrandMark.svelte";
	import {
		LOCAL_OPENAI_API_BASE_URL,
		LOCAL_OPENAI_MODEL_PREFIX,
		WEB_UI_VERSION,
		normalizeOllamaApiBaseUrl,
		toUserOllamaApiBaseUrl
	} from "$lib/constants";
	import toast from "svelte-french-toast";
	import { onDestroy, onMount, tick } from "svelte";
	import { info, settings, models, user, agentCapabilities } from "$lib/stores";
	import KnowledgeBaseManager from "./KnowledgeBaseManager.svelte";
	import {
		getThirdPartyModels,
		fetchLocalOpenAIModels,
		fetchProviderModelDetails,
		fetchProviderBalance,
		type ProviderBalance,
		type ProviderModelInfo
	} from "$lib/chat/openai";
	import { isDeepSeekProvider } from "$lib/chat/deepseek";
	import {
		AGENT_TOOL_META,
		resolveAgentPermissions,
		type AgentPermissionLevel
	} from "$lib/agent/harness";
	import { authFetch } from "$lib/client/http";

	export let show = false;

	type TabId = "experience" | "models" | "agent" | "knowledge" | "about";

	const tabs: { id: TabId; label: string; hint: string; icon: string }[] = [
		{
			id: "experience",
			label: "外观与偏好",
			hint: "主题外观、对话习惯、联网搜索、语音朗读与 AI 人设",
			icon: "M12 21s-6.716-4.35-9.428-8.03C.57 10.1 1.61 6.5 4.88 5.36c1.93-.67 4.05-.1 5.62 1.36L12 8.14l1.5-1.42c1.57-1.46 3.69-2.03 5.62-1.36 3.27 1.14 4.31 4.74 2.31 7.61C18.716 16.65 12 21 12 21z"
		},
		{
			id: "models",
			label: "模型与 API",
			hint: "DeepSeek 官方能力、本地模型与第三方 API 提供商",
			icon: "M12 2.5l8.5 4.75v9.5L12 21.5l-8.5-4.75v-9.5L12 2.5z M3.5 7.25L12 12l8.5-4.75 M12 12v9.5"
		},
		{
			id: "agent",
			label: "Agent 工具",
			hint: "沙箱工作区、命令执行环境与工具权限审批",
			icon: "M4 5h16a1 1 0 011 1v12a1 1 0 01-1 1H4a1 1 0 01-1-1V6a1 1 0 011-1z M7 9l3 3-3 3 M13 15h4"
		},
		{
			id: "knowledge",
			label: "知识库",
			hint: "文档上传、解析与向量检索",
			icon: "M4 5.5A2.5 2.5 0 016.5 3H20v16H6.5A2.5 2.5 0 004 21.5v-16z M4 19a2.5 2.5 0 012.5-2.5H20"
		},
		{
			id: "about",
			label: "关于",
			hint: "版本信息与相关链接",
			icon: "M12 21a9 9 0 100-18 9 9 0 000 18z M12 11v5 M12 8h.01"
		}
	];

	const PERMISSION_OPTIONS: { value: AgentPermissionLevel; label: string }[] = [
		{ value: "allow", label: "允许" },
		{ value: "ask", label: "询问" },
		{ value: "deny", label: "禁止" }
	];

	interface ProviderEntry {
		id: string;
		name: string;
		baseUrl: string;
		apiKey: string;
		hasApiKey: boolean;
		models: ProviderModelInfo[];
	}

	let selectedTab: TabId = "experience";
	let contentPane: HTMLDivElement | null = null;
	let prevShow = false;
	let autoSaveNotice = "";
	let autoSaveTimer: ReturnType<typeof setTimeout> | undefined;

	// 外观与偏好
	let API_BASE_URL = "";
	let localModelProvider: "ollama" | "openai-compatible" = "ollama";
	let localOpenAIBaseUrl = LOCAL_OPENAI_API_BASE_URL;
	let localOpenAIApiKey = "";
	let localOpenAIName = "本地兼容";
	let theme = "dark";
	let fontSize = "normal";
	let proactiveGreeting = true;
	let privacyMode = false;
	let webSearch = true;
	let searchEngine = "cn.bing.com";
	let customSearchUrl = "";
	let emotionSensing = true;
	let titleAutoGenerate = true;
	let responseAutoCopy = false;
	let topicDirectSend = false;
	let systemPrompt = "";
	let systemName = "";
	let systemAvatarInput: HTMLInputElement;
	let systemAvatarPreview = "";
	let systemAvatarChanged = false;
	let ttsRate = 1;
	let ttsVolume = 1;
	let requestFormat = "";

	const hiddenModelDefaults: Record<string, any> = {
		seed: 0,
		temperature: 0.8,
		repeat_penalty: 1.1,
		repeat_last_n: 64,
		mirostat: 0,
		mirostat_eta: 0.1,
		mirostat_tau: 5,
		top_k: 40,
		top_p: 0.9,
		stop: "",
		tfs_z: 1
	};
	let options: Record<string, any> = {
		num_ctx: 200000
	};

	// DeepSeek 官方能力
	let deepseekThinking = true;
	let deepseekReasoningEffort: "low" | "high" | "max" = "high";
	let deepseekWebSearch = true;
	let deepseekReadUrl = true;

	// Agent Harness
	let agentWorkspaceEnabled = true;
	let agentToolPermissions: Record<string, AgentPermissionLevel> = resolveAgentPermissions(null);

	// 本地模型管理
	let pullModelName = "";
	let pulling = false;
	let pullProgress = "";
	let deleting: Record<string, boolean> = {};
	let showDeleteModelConfirm = "";

	// API 提供商管理
	let providers: ProviderEntry[] = [];
	let newProviderName = "";
	let newProviderUrl = "";
	let newProviderKey = "";
	let showAddProvider = false;
	let editingProviderIndex: number | null = null;
	let fetchingModels: Record<string, boolean> = {};
	let balances: Record<string, ProviderBalance | null> = {};
	let balanceLoading: Record<string, boolean> = {};
	let balanceErrors: Record<string, string> = {};

	const deepseekProviders = () =>
		providers.filter((provider) => isDeepSeekProvider(provider));

	$: if (show && !prevShow) {
		prevShow = true;
		reloadFromStorage();
	}

	$: if (!show && prevShow) {
		prevShow = false;
		showAddProvider = false;
		editingProviderIndex = null;
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === "Escape" && show) {
			show = false;
			e.preventDefault();
		}
	}

	const selectTab = async (tabId: TabId) => {
		if (selectedTab === tabId) return;
		selectedTab = tabId;
		await tick();
		contentPane?.scrollTo({ top: 0 });
	};

	onDestroy(() => {
		clearTimeout(autoSaveTimer);
	});

	onMount(() => {
		window.addEventListener("keydown", handleKeydown);
		return () => {
			window.removeEventListener("keydown", handleKeydown);
		};
	});

	const notifyAutoSaved = () => {
		autoSaveNotice = "已自动保存";
		clearTimeout(autoSaveTimer);
		autoSaveTimer = setTimeout(() => {
			autoSaveNotice = "";
		}, 1600);
	};

	const writeLocalSettings = async (updated: Record<string, any>) => {
		const next = { ...$settings, ...updated };
		await settings.set(next);
		localStorage.setItem("settings", JSON.stringify(next));
		if ($user?.username) localStorage.setItem("settingsOwner", $user.username);
		return next;
	};

	const syncSettingsToServer = (next: Record<string, any>) => {
		authFetch("/api/user/settings", {
			method: "PUT",
			body: JSON.stringify({ settings: next })
		}).catch(() => {});
	};

	const persistSettingsPatch = async (patch: Record<string, any>) => {
		const next = await writeLocalSettings(patch);
		syncSettingsToServer(next);
		return next;
	};

	function normalizeProviderForUi(raw: any): ProviderEntry {
		const rawKey = typeof raw?.apiKey === "string" ? raw.apiKey : "";
		const masked = rawKey.includes("...") || /^\*+$/.test(rawKey);
		return {
			id: String(raw?.id ?? ""),
			name: String(raw?.name ?? ""),
			baseUrl: String(raw?.baseUrl ?? ""),
			apiKey: masked ? "" : rawKey,
			hasApiKey: Boolean(raw?.hasApiKey ?? masked),
			models: Array.isArray(raw?.models)
				? raw.models
						.filter((model: any) => model && typeof model.id === "string")
						.map((model: any) => ({
							id: model.id,
							name: typeof model.name === "string" && model.name ? model.name : model.id,
							context_window:
								typeof model.context_window === "number" ? model.context_window : undefined,
							max_output_tokens:
								typeof model.max_output_tokens === "number" ? model.max_output_tokens : undefined,
							input_modalities: Array.isArray(model.input_modalities)
								? model.input_modalities
								: undefined,
							output_modalities: Array.isArray(model.output_modalities)
								? model.output_modalities
								: undefined,
							effort:
								model.effort && typeof model.effort === "object"
									? {
											supported_levels: Array.isArray(model.effort.supported_levels)
												? model.effort.supported_levels
												: [],
											default_level:
												typeof model.effort.default_level === "string"
													? model.effort.default_level
													: undefined
									  }
									: undefined
						}))
				: []
		};
	}

	function loadProviders() {
		try {
			const raw = JSON.parse(localStorage.getItem("apiProviders") ?? "[]");
			providers = Array.isArray(raw) ? raw.map(normalizeProviderForUi) : [];
		} catch {
			providers = [];
		}
	}

	function refreshAllModels() {
		const localModels = ($models || []).filter((model: any) => model.source !== "third-party");
		models.set([...localModels, ...getThirdPartyModels()]);
	}

	async function saveProviders(successMessage?: string) {
		providers = providers.map((provider) => ({
			...provider,
			name: provider.name.trim(),
			baseUrl: provider.baseUrl.trim(),
			apiKey: provider.apiKey ?? ""
		}));
		localStorage.setItem("apiProviders", JSON.stringify(providers));
		try {
			const res = await authFetch("/api/providers", {
				method: "POST",
				body: JSON.stringify({ providers })
			});
			if (!res.ok) {
				const err = await res.json().catch(() => ({}));
				throw new Error(err.error || "保存 API 提供商失败");
			}
			const listRes = await authFetch("/api/providers");
			if (listRes.ok) {
				const remote = await listRes.json();
				if (Array.isArray(remote)) {
					providers = remote.map(normalizeProviderForUi);
					localStorage.setItem("apiProviders", JSON.stringify(providers));
					if ($user?.username) localStorage.setItem("apiProvidersOwner", $user.username);
				}
			}
			refreshAllModels();
			if (successMessage) toast.success(successMessage);
		} catch (error: any) {
			toast.error(error.message || "保存 API 提供商失败");
		}
	}

	function fillProviderPreset(name: string, url: string) {
		newProviderName = name;
		newProviderUrl = url;
	}

	function addProvider() {
		if (!newProviderName.trim() || !newProviderUrl.trim() || !newProviderKey.trim()) {
			toast.error("请填写提供商名称、API 地址和 API Key");
			return;
		}
		providers = [
			...providers,
			{
				id: Date.now().toString(36),
				name: newProviderName.trim(),
				baseUrl: newProviderUrl.trim(),
				apiKey: newProviderKey.trim(),
				hasApiKey: true,
				models: []
			}
		];
		newProviderName = "";
		newProviderUrl = "";
		newProviderKey = "";
		showAddProvider = false;
		saveProviders("提供商已添加");
	}

	function removeProvider(idx: number) {
		const target = providers[idx];
		providers = providers.filter((_, index) => index !== idx);
		if (editingProviderIndex === idx) editingProviderIndex = null;
		if (target) {
			const { [target.id]: _removedBalance, ...restBalances } = balances;
			balances = restBalances;
		}
		saveProviders("提供商已删除");
	}

	function toggleEditProvider(idx: number) {
		if (editingProviderIndex === idx) {
			const provider = providers[idx];
			if (!provider.name.trim() || !provider.baseUrl.trim()) {
				toast.error("请填写提供商名称和 API 地址");
				return;
			}
			editingProviderIndex = null;
			saveProviders("提供商已更新");
		} else {
			editingProviderIndex = idx;
		}
	}

	async function fetchProviderModels(idx: number) {
		const provider = providers[idx];
		if (!provider) return;
		fetchingModels = { ...fetchingModels, [provider.id]: true };
		toast("正在获取模型列表...");
		try {
			const details = await fetchProviderModelDetails(provider.id);
			const existingById = new Map(provider.models.map((model) => [model.id, model]));
			provider.models = details.map((model) => {
				const existing = existingById.get(model.id);
				return {
					...model,
					name:
						existing?.name && existing.name !== existing.id ? existing.name : model.name || model.id
				};
			});
			providers = [...providers];
			await saveProviders();
			toast.success(
				`已获取 ${details.length} 个模型${isDeepSeekProvider(provider) ? "及官方元数据" : ""}`
			);
		} catch (e: any) {
			toast.error("获取失败：" + (e.message || "未知错误"));
		} finally {
			fetchingModels = { ...fetchingModels, [provider.id]: false };
		}
	}

	async function loadProviderBalance(provider: ProviderEntry) {
		balanceLoading = { ...balanceLoading, [provider.id]: true };
		balanceErrors = { ...balanceErrors, [provider.id]: "" };
		try {
			const data = await fetchProviderBalance(provider.id);
			balances = { ...balances, [provider.id]: data };
		} catch (e: any) {
			balances = { ...balances, [provider.id]: null };
			balanceErrors = { ...balanceErrors, [provider.id]: e.message || "查询失败" };
		} finally {
			balanceLoading = { ...balanceLoading, [provider.id]: false };
		}
	}

	const formatCurrency = (currency: string, amount: string) => {
		const symbol = currency === "USD" ? "$" : currency === "CNY" ? "¥" : `${currency} `;
		return `${symbol}${amount}`;
	};

	const formatContextWindow = (tokens?: number) => {
		if (!tokens) return "";
		if (tokens >= 1000000) {
			const value = tokens / 1000000;
			return `${Number.isInteger(value) ? value : value.toFixed(1)}M 上下文`;
		}
		if (tokens >= 1000) return `${Math.round(tokens / 1000)}K 上下文`;
		return `${tokens} 上下文`;
	};

	const supportsImageInput = (model: ProviderModelInfo) =>
		Array.isArray(model.input_modalities) && model.input_modalities.includes("image");

	const effortLabel = (model: ProviderModelInfo) =>
		model.effort?.supported_levels?.length
			? `推理强度 ${model.effort.supported_levels.join("/")}`
			: "";

	const setDefaultModel = (modelName: string) => {
		persistSettingsPatch({ models: [modelName] });
		toast.success(`已设为默认模型：${modelName}`);
	};

	// DeepSeek 官方能力（自动保存）
	const updateDeepSeekToggle = (
		key: "deepseekThinking" | "deepseekWebSearch" | "deepseekReadUrl",
		value: boolean
	) => {
		if (key === "deepseekThinking") deepseekThinking = value;
		if (key === "deepseekWebSearch") deepseekWebSearch = value;
		if (key === "deepseekReadUrl") deepseekReadUrl = value;
		persistSettingsPatch({ [key]: value });
		notifyAutoSaved();
	};

	const setDeepSeekEffort = (value: "low" | "high" | "max") => {
		deepseekReasoningEffort = value;
		persistSettingsPatch({ deepseekReasoningEffort: value });
		notifyAutoSaved();
	};

	// Agent Harness（自动保存）
	const setAgentWorkspaceEnabled = (value: boolean) => {
		agentWorkspaceEnabled = value;
		persistSettingsPatch({ agentWorkspaceEnabled: value });
		notifyAutoSaved();
	};

	const updateAgentPermission = (toolName: string, value: AgentPermissionLevel) => {
		agentToolPermissions = { ...agentToolPermissions, [toolName]: value };
		persistSettingsPatch({ agentToolPermissions });
		notifyAutoSaved();
	};

	const agentToolGroups: { title: string; description: string; tools: typeof AGENT_TOOL_META }[] = [
		{
			title: "信息检索",
			description: "默认允许的只读信息工具，用于查时间、天气、网页、知识库和上传文件。",
			tools: AGENT_TOOL_META.filter((tool) => tool.group === "info")
		},
		{
			title: "计划与编排",
			description: "让 Agent 维护任务待办清单，跨步骤跟踪进展。",
			tools: AGENT_TOOL_META.filter((tool) => tool.group === "system")
		},
		{
			title: "工作区与命令",
			description:
				"仅作用于服务端沙箱工作区。写入/编辑默认每次询问；命令执行默认禁止且需要服务端环境变量开启。",
			tools: AGENT_TOOL_META.filter((tool) => tool.group === "workspace")
		}
	];

	const riskLabel = (risk: string) =>
		risk === "execute" ? "执行" : risk === "write" ? "写入" : "只读";

	const riskClass = (risk: string) =>
		risk === "execute"
			? "bg-red-50 text-red-600 dark:bg-red-900/30 dark:text-red-300"
			: risk === "write"
			? "bg-amber-50 text-amber-600 dark:bg-amber-900/30 dark:text-amber-300"
			: "bg-sage-50 text-sage-600 dark:bg-sage-500/15 dark:text-sage-300";

	const refreshAgentCapabilities = async () => {
		try {
			const res = await authFetch("/api/agent/workspace");
			if (!res.ok) return;
			const caps = await res.json();
			agentCapabilities.set({
				commandsEnabled: caps?.commandsEnabled === true,
				workspaceEnabled: caps?.workspaceEnabled !== false
			});
		} catch {
			/* keep current capabilities */
		}
	};

	const reloadFromStorage = () => {
		const stored = JSON.parse(localStorage.getItem("settings") ?? "{}");
		loadProviders();
		refreshAgentCapabilities();

		theme = stored.theme ?? localStorage.theme ?? "dark";
		if (theme === "system") applyTheme("system");
		fontSize = stored.fontSize ?? localStorage.getItem("fontSize") ?? "normal";
		proactiveGreeting = stored.proactiveGreeting ?? true;
		privacyMode = stored.privacyMode ?? false;
		titleAutoGenerate = stored.titleAutoGenerate ?? true;
		responseAutoCopy = stored.responseAutoCopy ?? false;
		topicDirectSend = stored.topicDirectSend ?? false;
		systemPrompt = stored.systemPrompt ?? "";
		systemName = stored.systemName ?? "";
		webSearch = stored.webSearch ?? true;
		searchEngine = stored.searchEngine ?? "cn.bing.com";
		customSearchUrl = stored.customSearchUrl ?? "";
		emotionSensing = stored.emotionSensing ?? true;
		const userData = JSON.parse(localStorage.getItem("user") ?? "{}");
		systemAvatarPreview = userData.system_avatar ?? "";
		systemAvatarChanged = false;
		API_BASE_URL = toUserOllamaApiBaseUrl(stored.API_BASE_URL);
		localModelProvider = stored.localModelProvider ?? "ollama";
		localOpenAIBaseUrl = stored.localOpenAIBaseUrl ?? LOCAL_OPENAI_API_BASE_URL;
		localOpenAIApiKey = stored.localOpenAIApiKey ?? "";
		localOpenAIName = stored.localOpenAIName ?? "本地兼容";
		ttsRate = stored.ttsRate ?? 1;
		ttsVolume = stored.ttsVolume ?? 1;
		requestFormat = stored.requestFormat ?? "";

		deepseekThinking = stored.deepseekThinking ?? true;
		deepseekReasoningEffort = ["low", "high", "max"].includes(stored.deepseekReasoningEffort)
			? stored.deepseekReasoningEffort
			: "high";
		deepseekWebSearch = stored.deepseekWebSearch ?? true;
		deepseekReadUrl = stored.deepseekReadUrl ?? true;

		agentWorkspaceEnabled = stored.agentWorkspaceEnabled ?? true;
		agentToolPermissions = resolveAgentPermissions(stored.agentToolPermissions);

		for (const key of Object.keys(options)) {
			if (stored[key] !== undefined && stored[key] !== "") {
				options[key] = stored[key];
			}
		}
		editingProviderIndex = null;
	};

	const pullModel = async () => {
		if (!pullModelName.trim()) {
			toast.error("请输入模型名称");
			return;
		}
		pulling = true;
		pullProgress = `正在拉取 ${pullModelName.trim()}...`;
		try {
			const res = await authFetch(`${normalizeOllamaApiBaseUrl($settings?.API_BASE_URL)}/pull`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ name: pullModelName.trim(), stream: true })
			});
			if (!res.ok) {
				const err = await res.json();
				throw new Error(err.error || "拉取失败");
			}
			const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
			while (true) {
				const { value, done } = await reader.read();
				if (done) break;
				try {
					const lines = value.split("\n").filter((line) => line !== "");
					for (const line of lines) {
						const data = JSON.parse(line);
						if (data.status) {
							pullProgress = data.status;
							if (data.completed && data.total) {
								pullProgress += ` (${Math.round((data.completed / data.total) * 100)}%)`;
							}
						}
					}
				} catch {}
			}
			toast.success(`模型 ${pullModelName.trim()} 拉取成功`);
			pullModelName = "";
		} catch (error: any) {
			toast.error(error.message || "拉取失败");
		} finally {
			pulling = false;
			pullProgress = "";
		}
	};

	const deleteModel = async (modelName: string) => {
		deleting[modelName] = true;
		deleting = { ...deleting };
		try {
			const res = await authFetch(`${normalizeOllamaApiBaseUrl($settings?.API_BASE_URL)}/delete`, {
				method: "DELETE",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ name: modelName })
			});
			if (!res.ok) {
				const err = await res.json();
				throw new Error(err.error || "删除失败");
			}
			toast.success(`模型 ${modelName} 已删除`);
			showDeleteModelConfirm = "";
		} catch (error: any) {
			toast.error(error.message || "删除失败");
		} finally {
			delete deleting[modelName];
			deleting = { ...deleting };
		}
	};

	const formatSize = (bytes: number) => {
		if (!bytes) return "N/A";
		if (bytes > 1e9) return (bytes / 1e9).toFixed(1) + " GB";
		if (bytes > 1e6) return (bytes / 1e6).toFixed(1) + " MB";
		if (bytes > 1e3) return (bytes / 1e3).toFixed(1) + " KB";
		return bytes + " B";
	};

	const localOpenAIModelsFromIds = (modelIds: string[]) =>
		modelIds.map((id) => ({
			name: `${LOCAL_OPENAI_MODEL_PREFIX}${id}`,
			details: {
				family: localOpenAIName || "本地 OpenAI 兼容",
				parameter_size: "Local",
				quantization_level: ""
			},
			size: 0,
			source: "local-openai"
		}));

	const saveLocalBackend = async () => {
		const next = await writeLocalSettings({
			API_BASE_URL: toUserOllamaApiBaseUrl(API_BASE_URL),
			localModelProvider,
			localOpenAIBaseUrl,
			localOpenAIApiKey,
			localOpenAIName
		});
		syncSettingsToServer(next);
		toast.success("本地模型配置已保存");
	};

	const checkOllamaConnection = async () => {
		if (localModelProvider === "openai-compatible") {
			try {
				const target = new URL(localOpenAIBaseUrl);
				if (target.origin === window.location.origin) {
					toast.error("本地兼容后端不能使用当前应用端口，请把模型服务换到其他端口");
					return;
				}
			} catch {
				toast.error("请输入有效的本地 API 地址");
				return;
			}
			try {
				const modelIds = await fetchLocalOpenAIModels(localOpenAIBaseUrl, localOpenAIApiKey);
				const thirdPartyModels = getThirdPartyModels();
				models.set([...localOpenAIModelsFromIds(modelIds), ...thirdPartyModels]);
				const next = await writeLocalSettings({
					localModelProvider,
					localOpenAIBaseUrl,
					localOpenAIApiKey,
					localOpenAIName
				});
				syncSettingsToServer(next);
				toast.success(`本地兼容服务连接已验证，获取到 ${modelIds.length} 个模型`);
			} catch (error: any) {
				toast.error("本地兼容服务连接失败：" + (error.message || "未知错误"));
			}
			return;
		}
		const apiBaseUrl = normalizeOllamaApiBaseUrl(API_BASE_URL);
		try {
			await getModels(apiBaseUrl);
			toast.success("服务器连接已验证");
			const next = await writeLocalSettings({
				API_BASE_URL: toUserOllamaApiBaseUrl(API_BASE_URL)
			});
			syncSettingsToServer(next);
			refreshAllModels();
		} catch {
			toast.error("服务器连接失败");
		}
	};

	const applyTheme = (value: string) => {
		document.documentElement.classList.remove("light", "dark");
		if (value === "system") {
			document.documentElement.classList.add(
				window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"
			);
		} else {
			document.documentElement.classList.add(value);
		}
		localStorage.theme = value;
	};

	const setTheme = (value: string) => {
		theme = value;
		applyTheme(value);
	};

	const applyFontSize = (size: string) => {
		const scale = size === "small" ? "0.875" : size === "large" ? "1.15" : "1";
		document.documentElement.style.setProperty("--font-size-scale", scale);
		localStorage.setItem("fontSize", size);
	};

	const setFontSize = (size: string) => {
		fontSize = size;
		applyFontSize(size);
	};

	const handleSystemAvatarUpload = (e: Event) => {
		const target = e.target as HTMLInputElement;
		const file = target.files?.[0];
		if (!file) return;
		const reader = new FileReader();
		reader.onload = (ev) => {
			const img = new Image();
			img.onload = () => {
				const canvas = document.createElement("canvas");
				const maxSize = 200;
				let w = img.width;
				let h = img.height;
				if (w > maxSize || h > maxSize) {
					const ratio = Math.min(maxSize / w, maxSize / h);
					w = Math.round(w * ratio);
					h = Math.round(h * ratio);
				}
				canvas.width = w;
				canvas.height = h;
				const ctx = canvas.getContext("2d");
				ctx?.drawImage(img, 0, 0, w, h);
				const base64 = canvas.toDataURL("image/jpeg", 0.85);
				systemAvatarPreview = base64;
				systemAvatarChanged = true;
			};
			img.src = ev.target?.result as string;
		};
		reader.readAsDataURL(file);
		target.value = "";
	};

	const removeSystemAvatar = () => {
		systemAvatarPreview = "";
		systemAvatarChanged = true;
	};

	const saveAllSettings = async () => {
		const updated: Record<string, any> = {
			API_BASE_URL: toUserOllamaApiBaseUrl(API_BASE_URL),
			localModelProvider,
			localOpenAIBaseUrl,
			localOpenAIApiKey,
			localOpenAIName,
			theme,
			fontSize,
			proactiveGreeting,
			privacyMode,
			webSearch,
			searchEngine,
			customSearchUrl,
			emotionSensing,
			titleAutoGenerate,
			responseAutoCopy,
			topicDirectSend,
			systemPrompt,
			systemName,
			ttsRate,
			ttsVolume,
			deepseekThinking,
			deepseekReasoningEffort,
			deepseekWebSearch,
			deepseekReadUrl,
			agentWorkspaceEnabled,
			agentToolPermissions,
			...hiddenModelDefaults,
			requestFormat: requestFormat !== "" ? requestFormat : undefined
		};

		for (const [key, value] of Object.entries(options)) {
			if (value !== "" && value !== undefined) {
				updated[key] = value;
			}
		}

		const next = await writeLocalSettings(updated);
		syncSettingsToServer(next);

		if (systemAvatarChanged) {
			const stored = JSON.parse(localStorage.getItem("user") ?? "{}");
			const token = stored.token;
			const headers: Record<string, string> = { "Content-Type": "application/json" };
			if (token) headers["Authorization"] = `Bearer ${token}`;
			try {
				const res = await fetch("/api/user/profile", {
					method: "PUT",
					headers,
					body: JSON.stringify({ systemAvatar: systemAvatarPreview || null })
				});
				if (res.ok) {
					const data = await res.json();
					const updatedUser = { ...stored, ...data.user };
					localStorage.setItem("user", JSON.stringify(updatedUser));
					user.set(updatedUser);
				}
			} catch {}
			systemAvatarChanged = false;
		}

		toast.success("设置已保存");
		show = false;
	};

	const getModels = async (url = "") => {
		if (localModelProvider === "openai-compatible") {
			const modelIds = await fetchLocalOpenAIModels(localOpenAIBaseUrl, localOpenAIApiKey);
			return { models: localOpenAIModelsFromIds(modelIds) };
		}
		const res = await authFetch(
			`${normalizeOllamaApiBaseUrl(url || $settings?.API_BASE_URL)}/tags`,
			{
				method: "GET",
				headers: {
					Accept: "application/json",
					"Content-Type": "application/json"
				}
			}
		);
		if (!res.ok) throw await res.json();
		return res.json();
	};

	const localModels = () =>
		$models.filter((model: any) => model.source !== "third-party" && model.name !== "hr");
</script>

<Modal bind:show widthClass="w-[960px] max-w-[calc(100vw-2rem)]">
	<div class="flex max-h-[calc(100dvh-2rem)] flex-col">
		<!-- Header -->
		<div
			class="flex items-center justify-between border-b border-rose-100/70 px-6 py-4 dark:border-gray-800 dark:text-gray-200"
		>
			<div class="flex items-center gap-2.5">
				<BrandMark size={24} />
				<span class="text-base font-semibold tracking-tight">设置</span>
				{#if autoSaveNotice}
					<span class="rounded-full bg-sage-50 px-2 py-0.5 text-[11px] text-sage-600 dark:bg-sage-500/15 dark:text-sage-300">
						{autoSaveNotice}
					</span>
				{/if}
			</div>
			<button
				class="ui-icon-btn"
				on:click={() => {
					show = false;
				}}
				aria-label="关闭设置"
			>
				<svg
					xmlns="http://www.w3.org/2000/svg"
					viewBox="0 0 20 20"
					fill="currentColor"
					class="w-5 h-5"
				>
					<path
						d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z"
					/>
				</svg>
			</button>
		</div>

		<div class="flex min-h-0 w-full flex-1 flex-col p-4 md:flex-row md:space-x-5 md:p-5">
			<!-- Tabs -->
			<div
				class="tabs mb-4 flex flex-row flex-shrink-0 space-x-1 overflow-x-auto rounded-2xl bg-rose-50/70 p-1.5 text-sm text-gray-600 dark:bg-gray-950/50 dark:text-gray-300 md:mb-0 md:w-48 md:flex-col md:space-x-0 md:space-y-1 md:self-start"
			>
				{#each tabs as tab}
					<button
						class="flex min-w-fit items-center gap-2.5 rounded-xl px-3 py-2.5 text-left transition {selectedTab ===
						tab.id
							? 'bg-white font-medium text-rose-700 shadow-sm ring-1 ring-rose-100 dark:bg-gray-800 dark:text-rose-200 dark:ring-0'
							: 'hover:bg-white/70 dark:hover:bg-gray-800/70'}"
						on:click={() => {
							selectTab(tab.id);
						}}
					>
						<svg
							xmlns="http://www.w3.org/2000/svg"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="1.6"
							stroke-linecap="round"
							stroke-linejoin="round"
							class="h-4 w-4 flex-shrink-0"
						>
							<path d={tab.icon} />
						</svg>
						<span>{tab.label}</span>
					</button>
				{/each}
				<div
					class="mt-auto hidden rounded-xl border border-rose-100/70 bg-white/60 px-3 py-2.5 text-[11px] leading-relaxed text-gray-400 dark:border-gray-800 dark:bg-gray-900/50 dark:text-gray-500 md:block"
				>
					{#if selectedTab === "experience"}
						外观与偏好保存后生效。
					{:else if selectedTab === "models" || selectedTab === "agent"}
						模型、DeepSeek 能力与 Agent 工具权限更改会自动保存并同步。
					{:else if selectedTab === "knowledge"}
						知识库文档保存在服务端数据库。
					{:else}
						情感疗愈伴侣 {WEB_UI_VERSION}
					{/if}
				</div>
			</div>

			<!-- Content -->
			<div class="flex min-h-0 w-full flex-col md:w-[700px]">
				<div class="mb-3 flex items-baseline gap-2 md:hidden">
					<span class="text-sm font-semibold text-gray-700 dark:text-gray-200">
						{tabs.find((tab) => tab.id === selectedTab)?.label}
					</span>
					<span class="truncate text-[11px] text-gray-400">
						{tabs.find((tab) => tab.id === selectedTab)?.hint}
					</span>
				</div>
				<div
					bind:this={contentPane}
					class="min-h-0 flex-1 space-y-5 overflow-y-auto pr-0.5 md:max-h-[calc(100dvh-13rem)] md:pr-1.5"
				>
					{#if selectedTab === "experience"}
						<div class="flex flex-col space-y-5">
							<!-- 外观 -->
							<section>
								<div class="ui-section-label">外观</div>
								<div class="ui-card divide-y divide-rose-100/60 dark:divide-gray-800">
									<div class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
										<div>
											<div class="text-sm">主题模式</div>
											<div class="mt-0.5 text-xs text-gray-400">选择浅色、深色或跟随系统</div>
										</div>
										<div
											class="inline-flex rounded-xl bg-gray-100/80 p-1 text-xs dark:bg-gray-800/80"
										>
											{#each [{ value: "dark", label: "深色" }, { value: "light", label: "浅色" }, { value: "system", label: "跟随系统" }] as option}
												<button
													class="rounded-lg px-3 py-1.5 transition {theme === option.value
														? 'bg-white font-medium text-rose-700 shadow-sm dark:bg-gray-900 dark:text-rose-200'
														: 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'}"
													on:click={() => setTheme(option.value)}
												>
													{option.label}
												</button>
											{/each}
										</div>
									</div>
									<div class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
										<div>
											<div class="text-sm">字体大小</div>
											<div class="mt-0.5 text-xs text-gray-400">调整聊天正文的显示比例</div>
										</div>
										<div
											class="inline-flex rounded-xl bg-gray-100/80 p-1 text-xs dark:bg-gray-800/80"
										>
											{#each [{ value: "small", label: "小" }, { value: "normal", label: "标准" }, { value: "large", label: "大" }] as option}
												<button
													class="rounded-lg px-3 py-1.5 transition {fontSize === option.value
														? 'bg-white font-medium text-rose-700 shadow-sm dark:bg-gray-900 dark:text-rose-200'
														: 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'}"
													on:click={() => setFontSize(option.value)}
												>
													{option.label}
												</button>
											{/each}
										</div>
									</div>
									<div class="flex items-center justify-between gap-3 px-4 py-3">
										<div class="flex items-center gap-3">
											<div
												class="flex h-10 w-10 flex-shrink-0 items-center justify-center overflow-hidden rounded-full bg-rose-100 dark:bg-rose-900/40"
											>
												{#if systemAvatarPreview}
													<img
														src={systemAvatarPreview}
														alt="system avatar"
														class="w-full h-full object-cover"
													/>
												{:else}
													<img
														src="/systemtouxiang2.png"
														alt="default"
														class="w-full h-full object-cover"
													/>
												{/if}
											</div>
											<div>
												<div class="text-sm">AI 头像</div>
												<div class="mt-0.5 text-xs text-gray-400">显示在聊天消息旁</div>
											</div>
										</div>
										<div class="flex gap-2">
											<button class="ui-btn-secondary min-h-[32px] px-3 py-1 text-xs" on:click={() => systemAvatarInput?.click()}>
												上传
											</button>
											<input
												type="file"
												accept="image/*"
												class="hidden"
												bind:this={systemAvatarInput}
												on:change={handleSystemAvatarUpload}
											/>
											{#if systemAvatarPreview}
												<button class="ui-btn-ghost min-h-[32px] px-3 py-1 text-xs" on:click={removeSystemAvatar}>
													移除
												</button>
											{/if}
										</div>
									</div>
								</div>
							</section>

							<!-- 对话偏好 -->
							<section>
								<div class="ui-section-label">对话偏好</div>
								<div class="ui-card divide-y divide-rose-100/60 dark:divide-gray-800">
									{#each [{ key: "proactiveGreeting", label: "主动问候", desc: "打开应用时 AI 主动打招呼" }, { key: "privacyMode", label: "隐私模式", desc: "对话内容不保存到数据库" }, { key: "titleAutoGenerate", label: "自动生成标题", desc: "首轮对话后自动总结会话标题" }, { key: "responseAutoCopy", label: "生成完成后自动复制", desc: "回复结束时自动复制到剪贴板" }, { key: "emotionSensing", label: "情绪感知", desc: "AI 自动感知并回应你的情绪状态" }, { key: "topicDirectSend", label: "点击话题直接发送", desc: "点击推荐话题后自动发送，无需手动确认" }] as item}
										<label class="flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5 hover:bg-gray-50/70 dark:hover:bg-gray-800/50">
											<div>
												<span class="text-sm">{item.label}</span>
												<div class="mt-0.5 text-xs text-gray-400">{item.desc}</div>
											</div>
											{#if item.key === "proactiveGreeting"}
												<input type="checkbox" class="h-4 w-4 rounded accent-rose-500" bind:checked={proactiveGreeting} />
											{:else if item.key === "privacyMode"}
												<input type="checkbox" class="h-4 w-4 rounded accent-rose-500" bind:checked={privacyMode} />
											{:else if item.key === "titleAutoGenerate"}
												<input type="checkbox" class="h-4 w-4 rounded accent-rose-500" bind:checked={titleAutoGenerate} />
											{:else if item.key === "responseAutoCopy"}
												<input type="checkbox" class="h-4 w-4 rounded accent-rose-500" bind:checked={responseAutoCopy} />
											{:else if item.key === "emotionSensing"}
												<input type="checkbox" class="h-4 w-4 rounded accent-rose-500" bind:checked={emotionSensing} />
											{:else}
												<input type="checkbox" class="h-4 w-4 rounded accent-rose-500" bind:checked={topicDirectSend} />
											{/if}
										</label>
									{/each}
								</div>
							</section>

							<!-- 联网搜索 -->
							<section>
								<div class="ui-section-label">联网搜索</div>
								<div class="ui-card divide-y divide-rose-100/60 dark:divide-gray-800">
									<label class="flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5 hover:bg-gray-50/70 dark:hover:bg-gray-800/50">
										<div>
											<span class="text-sm">发送前自动搜索</span>
											<div class="mt-0.5 text-xs text-gray-400">
												本地模型和普通第三方模型发送前会检索网页并注入参考结果
											</div>
										</div>
										<input type="checkbox" class="h-4 w-4 rounded accent-rose-500" bind:checked={webSearch} />
									</label>
									<div class="px-4 py-3">
										<div class="flex flex-wrap items-center justify-between gap-2">
											<span class="text-sm">搜索引擎</span>
											<select class="ui-select py-1.5 text-xs" bind:value={searchEngine}>
												<option value="cn.bing.com">Bing 中国 (cn.bing.com)</option>
												<option value="www.baidu.com">百度 (www.baidu.com)</option>
												<option value="www.bing.com">Bing 国际 (www.bing.com)</option>
												<option value="html.duckduckgo.com">DuckDuckGo</option>
												<option value="custom">自定义...</option>
											</select>
										</div>
										{#if searchEngine === "custom"}
											<input
												class="ui-field mt-2 py-2 text-xs"
												placeholder={"输入搜索引擎 URL，用 {query} 代表搜索词"}
												bind:value={customSearchUrl}
											/>
										{/if}
										<div class="mt-2 rounded-xl bg-rose-50/60 px-3 py-2 text-[11px] leading-relaxed text-rose-700/80 dark:bg-rose-500/10 dark:text-rose-200/80">
											使用 DeepSeek 模型时，如果已开启官方联网搜索工具，对话会直接走 DeepSeek
											服务端联网搜索，不再调用这里的外部搜索引擎。
										</div>
									</div>
								</div>
							</section>

							<!-- 上下文与语音 -->
							<section>
								<div class="ui-section-label">上下文与语音朗读</div>
								<div class="ui-card divide-y divide-rose-100/60 dark:divide-gray-800">
									<div class="px-4 py-3">
										<div class="flex items-center justify-between gap-3">
											<div>
												<span class="text-sm">上下文长度</span>
												<div class="mt-0.5 text-xs text-gray-400">
													控制模型可参考的历史对话长度，数值越大越占用模型资源
												</div>
											</div>
											<input
												bind:value={options.num_ctx}
												type="number"
												class="w-24 rounded-lg border border-gray-200 bg-transparent py-1 text-center text-sm dark:border-gray-600 dark:text-gray-300"
												min="512"
												max="200000"
												step="512"
											/>
										</div>
										<input
											type="range"
											min="512"
											max="200000"
											step="512"
											bind:value={options.num_ctx}
											class="mt-2 h-1.5 w-full cursor-pointer appearance-none rounded-full bg-gray-200 accent-rose-500 dark:bg-gray-600"
										/>
									</div>
									<div class="px-4 py-3">
										<div class="text-sm">浏览器语音朗读</div>
										<div class="mt-0.5 text-xs text-gray-400">
											点击聊天消息的“朗读”按钮时，直接调用当前浏览器提供的中文语音能力。
										</div>
										<div class="mt-3 grid gap-3 md:grid-cols-2">
											<label>
												<div class="mb-1 text-xs text-gray-500 dark:text-gray-400">
													语速 {Number(ttsRate).toFixed(1)}x
												</div>
												<input
													type="range"
													min="0.6"
													max="1.6"
													step="0.1"
													class="w-full accent-rose-500"
													bind:value={ttsRate}
												/>
											</label>
											<label>
												<div class="mb-1 text-xs text-gray-500 dark:text-gray-400">
													音量 {Math.round(Number(ttsVolume) * 100)}%
												</div>
												<input
													type="range"
													min="0"
													max="1"
													step="0.05"
													class="w-full accent-rose-500"
													bind:value={ttsVolume}
												/>
											</label>
										</div>
									</div>
								</div>
							</section>

							<!-- AI 人设 -->
							<section>
								<div class="ui-section-label">AI 人设</div>
								<div class="ui-card space-y-3 p-4">
									<div>
										<div class="mb-1 text-xs text-gray-500 dark:text-gray-400">AI 名称</div>
										<input
											type="text"
											bind:value={systemName}
											class="ui-field"
											placeholder="小愈"
										/>
									</div>
									<div>
										<div class="mb-1 text-xs text-gray-500 dark:text-gray-400">
											系统提示词
										</div>
										<textarea
											bind:value={systemPrompt}
											class="ui-field resize-none leading-relaxed"
											rows="4"
											placeholder="例如：你是一个温柔知心的情感陪伴AI，名叫小愈。你用温暖、共情的语气与用户交流..."
										/>
									</div>
								</div>
							</section>
						</div>
					{/if}

					{#if selectedTab === "models"}
						<div class="flex flex-col space-y-6">
							<!-- DeepSeek 官方能力 -->
							{#if deepseekProviders().length > 0}
								<section>
									<div class="mb-3 flex items-center justify-between">
										<div class="ui-section-label mb-0">DeepSeek 官方能力</div>
										<span
											class="inline-flex items-center gap-1.5 rounded-full bg-sage-50 px-2.5 py-1 text-[11px] font-medium text-sage-600 dark:bg-sage-500/15 dark:text-sage-300"
										>
											<span class="h-1.5 w-1.5 rounded-full bg-sage-500 dark:bg-sage-300" />
											已检测到 {deepseekProviders().map((provider) => provider.name).join("、")}
										</span>
									</div>
									<div class="ui-card overflow-hidden">
										<div class="border-b border-rose-100/60 bg-rose-50/40 px-4 py-3 text-xs leading-relaxed text-gray-600 dark:border-gray-800 dark:bg-rose-500/5 dark:text-gray-300">
											直接作用于你已配置的 DeepSeek 模型，无需修改现有 Base URL、API Key
											或模型列表。以下更改会自动保存。
										</div>
										<label class="flex cursor-pointer items-center justify-between gap-3 border-b border-rose-100/60 px-4 py-3 hover:bg-gray-50/70 dark:border-gray-800 dark:hover:bg-gray-800/50">
											<div>
												<span class="text-sm">深度思考</span>
												<div class="mt-0.5 text-xs text-gray-400">
													DeepSeek-V4.1 系列默认开启思考模式，先输出思考过程再给出回答
												</div>
											</div>
											<input
												type="checkbox"
												class="h-4 w-4 rounded accent-rose-500"
												checked={deepseekThinking}
												on:change={(event) =>
													updateDeepSeekToggle("deepseekThinking", event.currentTarget.checked)}
											/>
										</label>
										<div class="border-b border-rose-100/60 px-4 py-3 dark:border-gray-800">
											<div class="flex flex-wrap items-center justify-between gap-2">
												<div>
													<span class="text-sm">推理强度</span>
													<div class="mt-0.5 text-xs text-gray-400">
														对应 DeepSeek 的 reasoning_effort：low / high / max
													</div>
												</div>
												<div
													class="inline-flex rounded-xl bg-gray-100/80 p-1 text-xs dark:bg-gray-800/80 {deepseekThinking
														? ''
														: 'opacity-50'}"
												>
													{#each [{ value: "low", label: "低" }, { value: "high", label: "高" }, { value: "max", label: "最高" }] as option}
														<button
															class="rounded-lg px-3 py-1.5 transition disabled:cursor-not-allowed {deepseekReasoningEffort ===
															option.value
																? 'bg-white font-medium text-rose-700 shadow-sm dark:bg-gray-900 dark:text-rose-200'
																: 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'}"
															disabled={!deepseekThinking}
															on:click={() => setDeepSeekEffort(option.value)}
														>
															{option.label}
														</button>
													{/each}
												</div>
											</div>
											<div class="mt-2 text-[11px] text-gray-400">
												高 为默认档位；最高档思考更充分但耗时和 token 消耗更高。思考模式下
												temperature 不生效。
											</div>
										</div>
										<label class="flex cursor-pointer items-center justify-between gap-3 border-b border-rose-100/60 px-4 py-3 hover:bg-gray-50/70 dark:border-gray-800 dark:hover:bg-gray-800/50">
											<div>
												<span class="text-sm">官方联网搜索</span>
												<div class="mt-0.5 text-xs text-gray-400">
													声明 deepseek_web_search，由模型判断是否搜索，回答附带参考来源
												</div>
											</div>
											<input
												type="checkbox"
												class="h-4 w-4 rounded accent-rose-500"
												checked={deepseekWebSearch}
												on:change={(event) =>
													updateDeepSeekToggle("deepseekWebSearch", event.currentTarget.checked)}
											/>
										</label>
										<label class="flex cursor-pointer items-center justify-between gap-3 px-4 py-3 hover:bg-gray-50/70 dark:hover:bg-gray-800/50">
											<div>
												<span class="text-sm">阅读链接</span>
												<div class="mt-0.5 text-xs text-gray-400">
													声明 deepseek_read_url，自动识别消息中的链接并抓取网页内容答题
												</div>
											</div>
											<input
												type="checkbox"
												class="h-4 w-4 rounded accent-rose-500"
												checked={deepseekReadUrl}
												on:change={(event) =>
													updateDeepSeekToggle("deepseekReadUrl", event.currentTarget.checked)}
											/>
										</label>
									</div>
								</section>
							{/if}

							<!-- 本地模型 -->
							<section>
								<div class="ui-section-label">本地模型</div>
								<div class="ui-card space-y-3 p-4">
									<div>
										<div class="mb-1.5 text-xs text-gray-500 dark:text-gray-400">本地模型后端</div>
										<select class="ui-field py-2" bind:value={localModelProvider}>
											<option value="ollama">Ollama</option>
											<option value="openai-compatible"
												>OpenAI 兼容（vLLM / llama.cpp / LM Studio）</option
											>
										</select>
									</div>

									{#if localModelProvider === "ollama"}
										<div>
											<div class="mb-1.5 text-xs text-gray-500 dark:text-gray-400">
												Ollama API 地址
											</div>
											<div class="flex gap-2">
												<input class="ui-field flex-1 py-2" bind:value={API_BASE_URL} />
												<button class="ui-btn-secondary min-h-[38px] px-3 py-1.5 text-xs" on:click={checkOllamaConnection}>
													测试并保存
												</button>
											</div>
										</div>
										<div class="flex flex-wrap items-center gap-2 rounded-xl bg-gray-50/80 px-3 py-2 dark:bg-gray-900/60">
											<input
												class="ui-field min-w-0 flex-1 py-1.5 text-xs"
												placeholder="拉取新模型，例如 llama3:8b、qwen2.5:7b"
												bind:value={pullModelName}
												disabled={pulling}
											/>
											<button
												class="ui-btn-primary min-h-[34px] px-3 py-1 text-xs"
												on:click={pullModel}
												disabled={pulling || !pullModelName.trim()}
											>
												{pulling ? "拉取中..." : "拉取模型"}
											</button>
										</div>
										{#if pullProgress}
											<div class="text-xs text-gray-500 dark:text-gray-400">{pullProgress}</div>
										{/if}
									{:else}
										<div class="flex flex-wrap gap-2">
											{#each [{ name: "LM Studio", url: "http://localhost:1234/v1" }, { name: "vLLM", url: "http://localhost:8000/v1" }, { name: "llama.cpp", url: "http://localhost:8081/v1" }] as preset}
												<button
													class="rounded-lg bg-gray-100 px-2.5 py-1.5 text-xs transition hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700"
													on:click={() => {
														localOpenAIName = preset.name;
														localOpenAIBaseUrl = preset.url;
													}}>{preset.name}</button
												>
											{/each}
										</div>
										<div class="flex gap-2">
											<input
												class="ui-field w-28 py-2"
												placeholder="显示名称"
												bind:value={localOpenAIName}
											/>
											<input
												class="ui-field min-w-0 flex-1 py-2"
												placeholder="http://localhost:1234/v1"
												bind:value={localOpenAIBaseUrl}
											/>
											<button class="ui-btn-secondary min-h-[38px] px-3 py-1.5 text-xs" on:click={checkOllamaConnection}>
												测试并保存
											</button>
										</div>
										<input
											class="ui-field py-2"
											placeholder="API Key（可选，vLLM/LM Studio/llama.cpp 通常留空）"
											bind:value={localOpenAIApiKey}
										/>
										<div class="text-[11px] leading-relaxed text-gray-400 dark:text-gray-500">
											仅允许本机或内网地址，不能使用当前应用端口。模型将以 {LOCAL_OPENAI_MODEL_PREFIX}模型ID
											显示；llama.cpp 如默认占用 8080，请改用 8081 等端口。
										</div>
									{/if}

									<div class="flex items-center justify-between gap-2 border-t border-rose-100/60 pt-3 dark:border-gray-800">
										<div class="text-[11px] text-gray-400">
											连接测试通过会自动保存；也可以只保存当前配置。
										</div>
										<button class="ui-btn-ghost min-h-[32px] px-3 py-1 text-xs" on:click={saveLocalBackend}>
											保存配置
										</button>
									</div>
								</div>

								<div class="mt-3 overflow-hidden ui-card">
									<div
										class="flex items-center justify-between border-b border-rose-100/60 px-4 py-2.5 text-xs font-medium text-gray-500 dark:border-gray-800 dark:text-gray-400"
									>
										<span>
											本地模型（{localModelProvider === "ollama"
												? "Ollama"
												: localOpenAIName || "OpenAI 兼容"}）
										</span>
										{#if localModelProvider === "ollama"}
											<span class="font-normal text-gray-400">v{$info?.ollama?.version ?? "未知"}</span>
										{/if}
									</div>
									{#if localModels().length === 0}
										<div class="py-4 text-center text-xs text-gray-400">暂无本地模型</div>
									{:else}
										{#each localModels() as model}
											<div class="flex items-center justify-between px-4 py-2.5 hover:bg-gray-50/70 dark:hover:bg-gray-800/50">
												<div class="min-w-0 flex-1">
													<div class="truncate text-sm font-medium">{model.name}</div>
													<div class="mt-0.5 text-[11px] text-gray-400">
														{formatSize(model.size)} · {model.details?.family ?? ""} · {model
															.details?.parameter_size ?? ""} · {model.details
															?.quantization_level ?? ""}
													</div>
												</div>
												{#if showDeleteModelConfirm === model.name}
													<div class="ml-2 flex items-center gap-1">
														<span class="text-xs text-red-400">确认删除?</span>
														<button
															class="rounded bg-red-500 px-2 py-1 text-xs text-white transition hover:bg-red-600"
															on:click={() => deleteModel(model.name)}
															disabled={deleting[model.name]}>确认</button
														>
														<button
															class="rounded bg-gray-200 px-2 py-1 text-xs transition hover:bg-gray-300 dark:bg-gray-600 dark:hover:bg-gray-500"
															on:click={() => {
																showDeleteModelConfirm = "";
															}}>取消</button
														>
													</div>
												{:else}
													<button
														class="ml-1 flex-shrink-0 rounded p-1 transition hover:bg-rose-100 dark:hover:bg-rose-900/30"
														on:click={() => setDefaultModel(model.name)}
														title="设为默认模型"
													>
														<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" class="h-4 w-4 text-rose-400">
															<path
																fill-rule="evenodd"
																d="M10 17a.75.75 0 01-.75-.75V5.612L5.29 9.77a.75.75 0 01-1.08-1.04l5.25-5.5a.75.75 0 011.08 0l5.25 5.5a.75.75 0 11-1.08 1.04l-3.96-4.158V16.25A.75.75 0 0110 17z"
																clip-rule="evenodd"
															/>
														</svg>
													</button>
													{#if model.source !== "local-openai"}
														<button
															class="ml-1 flex-shrink-0 rounded p-1 transition hover:bg-red-100 dark:hover:bg-red-900/30"
															on:click={() => {
																showDeleteModelConfirm = model.name;
															}}
															title="删除模型"
														>
															<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="h-4 w-4 text-red-400">
																<path
																	stroke-linecap="round"
																	stroke-linejoin="round"
																	d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0"
																/>
															</svg>
														</button>
													{/if}
												{/if}
											</div>
										{/each}
									{/if}
								</div>
							</section>

							<!-- 第三方 API 提供商 -->
							<section>
								<div class="mb-1 ui-section-label">第三方 API 提供商</div>
								<div class="mb-3 text-xs text-gray-400 dark:text-gray-500">
									支持 OpenAI、DeepSeek、通义千问等兼容 OpenAI API 格式的服务。浏览器只保存脱敏
									Key，真实密钥由服务端加密存储。
								</div>

								{#if showAddProvider}
									<div class="ui-card mb-3 space-y-2 p-3">
										<div class="flex flex-wrap gap-1.5">
											<button
												class="rounded-lg bg-rose-50 px-2.5 py-1 text-[11px] text-rose-600 transition hover:bg-rose-100 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20"
												on:click={() => fillProviderPreset("DeepSeek", "https://api.deepseek.com/v1")}
											>
												DeepSeek 预设
											</button>
											<button
												class="rounded-lg bg-gray-100 px-2.5 py-1 text-[11px] text-gray-600 transition hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700"
												on:click={() => fillProviderPreset("OpenAI", "https://api.openai.com/v1")}
											>
												OpenAI 预设
											</button>
											<button
												class="rounded-lg bg-gray-100 px-2.5 py-1 text-[11px] text-gray-600 transition hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700"
												on:click={() =>
													fillProviderPreset(
														"通义千问",
														"https://dashscope.aliyuncs.com/compatible-mode/v1"
													)}
											>
												通义千问预设
											</button>
										</div>
										<input
											class="ui-field py-2"
											placeholder="提供商名称（如 DeepSeek）"
											bind:value={newProviderName}
										/>
										<input
											class="ui-field py-2"
											placeholder="API 地址（如 https://api.deepseek.com/v1）"
											bind:value={newProviderUrl}
										/>
										<div class="flex gap-2">
											<input
												class="ui-field min-w-0 flex-1 py-2"
												placeholder="API Key"
												type="password"
												autocomplete="off"
												bind:value={newProviderKey}
											/>
											<button
												class="ui-btn-primary min-h-[38px] px-4 py-1.5 text-xs"
												on:click={addProvider}
												disabled={!newProviderName.trim() || !newProviderUrl.trim() || !newProviderKey.trim()}
											>
												添加
											</button>
											<button
												class="ui-btn-ghost min-h-[38px] px-3 py-1.5 text-xs"
												on:click={() => {
													showAddProvider = false;
												}}
											>
												取消
											</button>
										</div>
										<div class="text-[11px] leading-relaxed text-gray-400">
											DeepSeek 使用 https://api.deepseek.com/v1 即可自动识别并启用思考模式、官方联网搜索、阅读链接、视觉输入与余额查询。
										</div>
									</div>
								{:else}
									<button
										class="mb-3 w-full rounded-xl border border-dashed border-rose-200 bg-rose-50/70 py-2.5 text-sm font-medium text-rose-600 transition hover:bg-rose-100/70 dark:border-rose-800 dark:bg-rose-900/20 dark:text-rose-400 dark:hover:bg-rose-900/40"
										on:click={() => {
											showAddProvider = true;
										}}
									>
										+ 添加提供商
									</button>
								{/if}

								{#each providers as provider, i (provider.id)}
									{@const deepseek = isDeepSeekProvider(provider)}
									<div class="ui-card mb-2.5 p-3">
										<div class="mb-2 flex flex-wrap items-center gap-2">
											{#if editingProviderIndex === i}
												<input
													class="ui-field min-w-[120px] flex-1 py-1.5 text-xs"
													bind:value={provider.name}
													placeholder="名称"
												/>
											{:else}
												<span class="text-sm font-medium">{provider.name}</span>
											{/if}
											{#if deepseek}
												<span
													class="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-medium text-rose-600 dark:bg-rose-500/15 dark:text-rose-300"
												>
													DeepSeek 官方能力已启用
												</span>
											{/if}
											<div class="ml-auto flex flex-wrap gap-1">
												<button
													class="rounded-lg bg-gray-100 px-2 py-1 text-xs transition hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700"
													on:click={() => toggleEditProvider(i)}
												>
													{editingProviderIndex === i ? "保存" : "编辑"}
												</button>
												<button
													class="rounded-lg bg-gray-100 px-2 py-1 text-xs transition hover:bg-gray-200 disabled:opacity-50 dark:bg-gray-800 dark:hover:bg-gray-700"
													on:click={() => fetchProviderModels(i)}
													disabled={fetchingModels[provider.id]}
												>
													{fetchingModels[provider.id] ? "获取中..." : "获取模型"}
												</button>
												<button
													class="rounded-lg bg-red-50 px-2 py-1 text-xs text-red-500 transition hover:bg-red-100 dark:bg-red-900/30 dark:hover:bg-red-900/50"
													on:click={() => removeProvider(i)}
												>
													删除
												</button>
											</div>
										</div>

										{#if editingProviderIndex === i}
											<div class="mb-2 space-y-2">
												<input
													class="ui-field py-1.5 text-xs"
													bind:value={provider.baseUrl}
													placeholder="API 地址"
												/>
												<input
													class="ui-field py-1.5 text-xs"
													type="password"
													autocomplete="off"
													bind:value={provider.apiKey}
													placeholder={provider.hasApiKey
														? "已保存 API Key（留空保持不变，输入新值可替换）"
														: "API Key"}
												/>
											</div>
										{:else}
											<div class="mb-1 flex flex-wrap items-center gap-2 text-xs text-gray-400">
												<span class="truncate">{provider.baseUrl}</span>
												{#if provider.hasApiKey}
													<span class="rounded-full bg-gray-100 px-1.5 py-0.5 text-[10px] dark:bg-gray-800">
														密钥已配置
													</span>
												{/if}
											</div>
										{/if}

										{#if deepseek}
											<div class="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-rose-50/60 px-2.5 py-1.5 text-xs dark:bg-rose-500/10">
												{#if balanceLoading[provider.id]}
													<span class="text-gray-500 dark:text-gray-400">正在查询余额…</span>
												{:else if balances[provider.id]}
													{@const balance = balances[provider.id]}
													<span
														class={balance.is_available
															? "text-sage-600 dark:text-sage-300"
															: "text-red-500 dark:text-red-400"}
													>
														{balance.is_available ? "可用余额" : "余额不足"}
													</span>
													{#each balance.balance_infos as balanceInfo}
														<span class="font-medium">
															{formatCurrency(balanceInfo.currency, balanceInfo.total_balance)}
														</span>
														<span class="text-[11px] text-gray-400">
															充值 {balanceInfo.topped_up_balance} · 赠金 {balanceInfo.granted_balance}
														</span>
													{/each}
												{:else if balanceErrors[provider.id]}
													<span class="text-red-500 dark:text-red-400">{balanceErrors[provider.id]}</span>
												{:else}
													<span class="text-gray-400">DeepSeek 账户余额</span>
												{/if}
												<button
													class="ml-auto text-rose-500 transition hover:text-rose-600 disabled:opacity-50 dark:text-rose-300"
													on:click={() => loadProviderBalance(provider)}
													disabled={balanceLoading[provider.id]}
												>
													{balances[provider.id] ? "刷新余额" : "查询余额"}
												</button>
											</div>
										{/if}

										{#if provider.models.length > 0}
											<div class="mt-2 max-h-56 space-y-1.5 overflow-y-auto">
												{#each provider.models as model (model.id)}
													<div class="flex items-start justify-between gap-2 rounded-xl bg-gray-50/80 px-2.5 py-2 dark:bg-gray-900/70">
														<div class="min-w-0">
															<div class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
																<span class="truncate text-xs font-medium">{model.name || model.id}</span>
																{#if model.name && model.name !== model.id}
																	<span class="text-[10px] text-gray-400">{model.id}</span>
																{/if}
															</div>
															{#if model.context_window || supportsImageInput(model) || model.effort?.supported_levels?.length}
																<div class="mt-1 flex flex-wrap gap-1">
																	{#if model.context_window}
																		<span class="rounded-full bg-white px-1.5 py-0.5 text-[10px] text-gray-500 ring-1 ring-gray-100 dark:bg-gray-800 dark:text-gray-400 dark:ring-gray-700">
																			{formatContextWindow(model.context_window)}
																		</span>
																	{/if}
																	{#if supportsImageInput(model)}
																		<span class="rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] text-rose-600 dark:bg-rose-500/15 dark:text-rose-300">
																			支持图片
																		</span>
																	{/if}
																	{#if effortLabel(model)}
																		<span class="rounded-full bg-white px-1.5 py-0.5 text-[10px] text-gray-500 ring-1 ring-gray-100 dark:bg-gray-800 dark:text-gray-400 dark:ring-gray-700">
																			{effortLabel(model)}
																		</span>
																	{/if}
																</div>
															{/if}
														</div>
														<button
															class="flex-shrink-0 text-xs text-rose-500 transition hover:text-rose-600 dark:text-rose-300"
															on:click={() => setDefaultModel(`${provider.name}/${model.id}`)}
															title="设为默认模型"
														>
															设为默认
														</button>
													</div>
												{/each}
											</div>
										{:else}
											<div class="mt-1 text-xs text-gray-400">
												尚未获取模型列表，点击“获取模型”会同时读取上下文、视觉与推理强度元数据
											</div>
										{/if}
									</div>
								{/each}

								{#if providers.length === 0}
									<div class="py-4 text-center text-xs text-gray-400">暂无配置的 API 提供商</div>
								{/if}
							</section>
						</div>
					{/if}

					{#if selectedTab === "agent"}
						<div class="flex flex-col space-y-5">
							<section>
								<div class="mb-3 flex items-center justify-between">
									<div class="ui-section-label mb-0">Agent Harness</div>
									<span
										class="rounded-full bg-sage-50 px-2.5 py-1 text-[11px] font-medium text-sage-600 dark:bg-sage-500/15 dark:text-sage-300"
									>
										默认只读 · 写入与命令需审批
									</span>
								</div>
								<div class="ui-card overflow-hidden">
									<label class="flex cursor-pointer items-center justify-between gap-3 px-4 py-3 hover:bg-gray-50/70 dark:hover:bg-gray-800/50">
										<div>
											<span class="text-sm">启用沙箱工作区</span>
											<div class="mt-0.5 text-xs leading-relaxed text-gray-400">
												为每个用户提供独立服务端工作区，Agent 可列出、读取、搜索、写入和编辑其中的文件；路径无法离开工作区。
											</div>
										</div>
										<input
											type="checkbox"
											class="h-4 w-4 rounded accent-rose-500"
											checked={agentWorkspaceEnabled}
											on:change={(event) =>
												setAgentWorkspaceEnabled(event.currentTarget.checked)}
										/>
									</label>
									<div class="border-t border-rose-100/60 px-4 py-3 dark:border-gray-800">
										<div class="flex flex-wrap items-center justify-between gap-2">
											<span class="text-sm">服务端命令执行环境</span>
											<span
												class="rounded-full px-2 py-0.5 text-[11px] font-medium {$agentCapabilities.commandsEnabled
													? 'bg-sage-50 text-sage-600 dark:bg-sage-500/15 dark:text-sage-300'
													: 'bg-amber-50 text-amber-600 dark:bg-amber-900/30 dark:text-amber-300'}"
											>
												{$agentCapabilities.commandsEnabled ? "已开启" : "未开启"}
											</span>
										</div>
										<div class="mt-1.5 text-xs leading-relaxed text-gray-400">
											白名单命令：node、git、python、python3、py、rg。以无 shell 方式在工作区目录运行，带超时与输出上限，并清除服务端敏感环境变量。
											{#if !$agentCapabilities.commandsEnabled}
												需要在服务端设置环境变量 <code class="rounded bg-gray-100 px-1 py-0.5 text-[11px] dark:bg-gray-800">AGENT_ENABLE_COMMAND_TOOL=true</code>
												并重启服务后才能执行命令。
											{/if}
										</div>
									</div>
								</div>
							</section>

							<section>
								<div class="ui-section-label">工具权限</div>
								<div class="space-y-3">
									{#each agentToolGroups as group}
										<div class="ui-card overflow-hidden">
											<div class="border-b border-rose-100/60 bg-rose-50/30 px-4 py-2.5 dark:border-gray-800 dark:bg-rose-500/5">
												<div class="text-xs font-semibold text-gray-700 dark:text-gray-200">
													{group.title}
												</div>
												<div class="mt-0.5 text-[11px] leading-relaxed text-gray-400">
													{group.description}
												</div>
											</div>
											<div class="divide-y divide-rose-100/60 dark:divide-gray-800">
												{#each group.tools as tool}
													<div class="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
														<div class="min-w-0 flex-1">
															<div class="flex flex-wrap items-center gap-1.5">
																<span class="text-sm">{tool.label}</span>
																<code class="text-[10px] text-gray-400">{tool.name}</code>
																<span
																	class="rounded-full px-1.5 py-0.5 text-[10px] {riskClass(tool.risk)}"
																>
																	{riskLabel(tool.risk)}
																</span>
																{#if tool.name === "run_command" && !$agentCapabilities.commandsEnabled}
																	<span class="text-[10px] text-amber-500">服务端未开启</span>
																{/if}
															</div>
															<div class="mt-0.5 text-xs text-gray-400">{tool.description}</div>
														</div>
														<div
															class="inline-flex flex-shrink-0 rounded-xl bg-gray-100/80 p-1 text-xs dark:bg-gray-800/80"
														>
															{#each PERMISSION_OPTIONS as option}
																{@const active = agentToolPermissions[tool.name] === option.value}
																<button
																	class="rounded-lg px-2.5 py-1 transition {active
																		? option.value === 'deny'
																			? 'bg-white font-medium text-red-600 shadow-sm dark:bg-gray-900 dark:text-red-300'
																			: option.value === 'ask'
																			? 'bg-white font-medium text-amber-600 shadow-sm dark:bg-gray-900 dark:text-amber-300'
																			: 'bg-white font-medium text-sage-600 shadow-sm dark:bg-gray-900 dark:text-sage-300'
																		: 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'}"
																	on:click={() => updateAgentPermission(tool.name, option.value)}
																>
																	{option.label}
																</button>
															{/each}
														</div>
													</div>
												{/each}
											</div>
										</div>
									{/each}
								</div>
								<div class="mt-3 rounded-xl border border-rose-100/70 bg-rose-50/40 px-3.5 py-2.5 text-[11px] leading-relaxed text-gray-500 dark:border-gray-800 dark:bg-gray-900/40 dark:text-gray-400">
									权限修改会自动保存并同步。选择“询问”时，Agent 会在执行前暂停并在对话中展示操作详情，由你点击“允许执行”或“拒绝”；选择“禁止”时该工具不会出现在 Agent 工具列表中。
								</div>
							</section>
						</div>
					{/if}

					{#if selectedTab === "knowledge"}
						<div class="flex flex-col space-y-4">
							<div>
								<div class="ui-section-label">知识库管理</div>
								<KnowledgeBaseManager />
							</div>
						</div>
					{/if}

					{#if selectedTab === "about"}
						<div class="flex flex-col items-center space-y-4 py-8">
							<BrandMark size={56} />
							<div class="text-lg font-semibold text-gray-900 dark:text-gray-100">情感疗愈伴侣</div>
							<p class="text-xs text-gray-500 dark:text-gray-400">安静的角落，陪你慢慢说</p>
							<div class="flex flex-wrap justify-center gap-1.5 pt-2 text-[11px] text-gray-500 dark:text-gray-400">
								{#each ["SvelteKit", "Tailwind CSS", "Ollama", "OpenAI 兼容", "DeepSeek 官方能力", "MySQL"] as tech}
									<span class="rounded-full bg-white/80 px-2.5 py-1 ring-1 ring-rose-100/80 dark:bg-gray-900/60 dark:ring-gray-800">
										{tech}
									</span>
								{/each}
							</div>
							<div class="flex flex-wrap justify-center gap-4 pt-2">
								<a
									href="https://api-docs.deepseek.com/zh-cn/"
									target="_blank"
									rel="noreferrer"
									class="text-xs text-gray-400 underline hover:text-gray-600 dark:hover:text-gray-300"
								>
									DeepSeek API 文档
								</a>
								<a
									href="https://ollama.com"
									target="_blank"
									rel="noreferrer"
									class="text-xs text-gray-400 underline hover:text-gray-600 dark:hover:text-gray-300"
								>
									Ollama
								</a>
								<a
									href="https://github.com/zhouyvming/EmotionalHealingCompanion"
									target="_blank"
									rel="noreferrer"
									class="text-xs text-gray-400 underline hover:text-gray-600 dark:hover:text-gray-300"
								>
									GitHub
								</a>
							</div>
							<div class="pt-2 text-[11px] text-gray-400 dark:text-gray-500">{WEB_UI_VERSION}</div>
						</div>
					{/if}
				</div>

				{#if selectedTab === "experience"}
					<div class="mt-3 flex justify-end border-t border-gray-100 pt-4 dark:border-gray-800">
						<button class="ui-btn-primary px-6" on:click={saveAllSettings}>保存设置</button>
					</div>
				{/if}
			</div>
		</div>
	</div>
</Modal>

<style>
	.tabs::-webkit-scrollbar {
		display: none;
	}
	.tabs {
		-ms-overflow-style: none;
		scrollbar-width: none;
	}
</style>
