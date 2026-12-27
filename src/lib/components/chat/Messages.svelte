<script lang="ts">
	import { marked } from "marked";
	import tippy from "tippy.js";
	import hljs from "highlight.js/lib/core";
	import bash from "highlight.js/lib/languages/bash";
	import css from "highlight.js/lib/languages/css";
	import json from "highlight.js/lib/languages/json";
	import markdown from "highlight.js/lib/languages/markdown";
	import python from "highlight.js/lib/languages/python";
	import typescript from "highlight.js/lib/languages/typescript";
	import xml from "highlight.js/lib/languages/xml";
	import "highlight.js/styles/github-dark.min.css";
	import auto_render from "katex/dist/contrib/auto-render.mjs";
	import "katex/dist/katex.min.css";

	import { user, settings, moodHistory } from "$lib/stores";
	import { localDateString } from "$lib/utils";
	import { tick, onDestroy } from "svelte";
	import { copyToClipboard } from "$lib/chat/ollama";
	import { describeDeepSeekTool } from "$lib/chat/deepseek";
	import toast from "svelte-french-toast";
	import DOMPurify from "dompurify";
	import ModelSelector from "./ModelSelector.svelte";
	import KnowledgeBaseSelector from "./KnowledgeBaseSelector.svelte";
	import BrandMark from "$lib/components/common/BrandMark.svelte";
	import { createBrowserTtsPlayback, type TtsPlayback } from "$lib/client/tts-player";
	import {
		ensureFilesParsed,
		isImageFile,
		parseUploadedFile,
		type UploadingFile
	} from "$lib/client/fileParser";

	hljs.registerLanguage("bash", bash);
	hljs.registerLanguage("css", css);
	hljs.registerLanguage("json", json);
	hljs.registerLanguage("markdown", markdown);
	hljs.registerLanguage("python", python);
	hljs.registerLanguage("typescript", typescript);
	hljs.registerLanguage("javascript", typescript);
	hljs.registerLanguage("xml", xml);
	hljs.registerLanguage("html", xml);

	const purifyConfig = {
		ALLOWED_TAGS: [
			"a",
			"b",
			"br",
			"code",
			"div",
			"em",
			"h1",
			"h2",
			"h3",
			"h4",
			"h5",
			"h6",
			"hr",
			"i",
			"img",
			"li",
			"ol",
			"p",
			"pre",
			"span",
			"strong",
			"table",
			"tbody",
			"td",
			"th",
			"thead",
			"tr",
			"ul",
			"blockquote",
			"sup",
			"sub",
			"del",
			"input",
			"math",
			"semantics",
			"mrow",
			"mi",
			"mo",
			"mn",
			"msup",
			"mfrac",
			"msqrt",
			"munder",
			"mover",
			"mtable",
			"mtr",
			"mtd"
		],
		ALLOWED_ATTR: ["href", "target", "class", "id", "style", "checked", "type", "disabled"],
		ALLOW_DATA_ATTR: false
	};

	export let regenerateResponse: Function;
	export let submitPrompt: Function = () => {};
	export let autoScroll;
	export let selectedModels;
	export let prompt = "";
	export let uploadingFiles: UploadingFile[] = [];
	export let history: any = {};
	export let messages: any[] = [];
	export let agentMode = false;
	export let onBranchNavigate: () => Promise<void> = async () => {};
	export let editMessage: Function = async () => {};
	export let deleteMessage: Function = async () => {};
	export let kbId = "";
	export let scrollToBottom: (behavior?: ScrollBehavior) => void = () => {};
	export let onAgentApproval: (approvalId: string, approved: boolean) => void = () => {};
	let editingMessageId: string | null = null;
	let editContent = "";
	let currentTtsAudio: TtsPlayback | null = null;
	let speakingMessageId = "";

	const suggestedTopics = [
		{ emoji: "💭", text: "今天心情不太好，想聊聊天" },
		{ emoji: "❤️", text: "最近有些焦虑，需要一些安慰" },
		{ emoji: "🌟", text: "分享一件今天发生的小事" },
		{ emoji: "🫂", text: "感到孤单，想要有人陪" },
		{ emoji: "🌈", text: "告诉我一些让人开心的话" },
		{ emoji: "🧠", text: "帮我分析一下最近的情绪" }
	];

	const moodOptions = [
		{ emoji: "😊", label: "开心", score: 5 },
		{ emoji: "😌", label: "平静", score: 4 },
		{ emoji: "😐", label: "一般", score: 3 },
		{ emoji: "😔", label: "低落", score: 2 },
		{ emoji: "😢", label: "难过", score: 1 }
	];

	$: hour = new Date().getHours();
	$: greeting =
		hour < 5
			? "夜深了"
			: hour < 11
			? "早上好"
			: hour < 13
			? "中午好"
			: hour < 18
			? "下午好"
			: "晚上好";
	$: todayMood = $moodHistory.find((entry) => entry.date === localDateString());

	function fillPrompt(text: string) {
		const ta = document.getElementById("chat-textarea") as HTMLTextAreaElement | null;
		if (ta) {
			ta.value = text;
			ta.dispatchEvent(new Event("input", { bubbles: true }));
			ta.focus();
		}
	}

	$: if (messages && messages.length > 0 && (messages.at(-1).done ?? false)) {
		(async () => {
			await tick();
			renderLatex();
			highlightNewCodeBlocks();
			createCopyCodeBlockButton();
			for (const message of messages) {
				if (message.info) {
					const el = document.getElementById(`info-${message.id}`);
					if (el && !el.hasAttribute("data-tippy-added")) {
						el.setAttribute("data-tippy-added", "true");
						tippy(`#info-${message.id}`, {
							content: `<span class="text-xs">token/s: ${
								Math.round(
									((message.info.eval_count ?? 0) / (message.info.eval_duration / 1000000000)) * 100
								) / 100
							} tokens<br/>
								total_duration: ${Math.round(((message.info.total_duration ?? 0) / 1000000) * 100) / 100}ms<br/>
								load_duration: ${Math.round(((message.info.load_duration ?? 0) / 1000000) * 100) / 100}ms<br/>
								prompt_eval_count: ${message.info.prompt_eval_count ?? "N/A"}<br/>
								eval_count: ${message.info.eval_count ?? "N/A"}<br/>
								eval_duration: ${Math.round(((message.info.eval_duration ?? 0) / 1000000) * 100) / 100}ms</span>`,
							allowHTML: true
						});
					}
				}
			}
		})();
	}

	$: if (autoScroll && messages && messages.length > 0) {
		(async () => {
			await tick();
			scrollToBottom();
		})();
	}

	const highlightNewCodeBlocks = () => {
		document.querySelectorAll("pre code:not([data-highlighted])").forEach((block) => {
			hljs.highlightElement(block as HTMLElement);
			block.setAttribute("data-highlighted", "true");
		});
	};

	const createCopyCodeBlockButton = () => {
		document.querySelectorAll("pre:not([data-copy-added])").forEach((block) => {
			if (navigator.clipboard && block.childNodes.length < 2 && block.id !== "user-message") {
				block.setAttribute("data-copy-added", "true");
				const code = block.querySelector("code");
				if (!code) return;
				code.style.borderTopRightRadius = "0";
				code.style.borderTopLeftRadius = "0";
				const topBarDiv = document.createElement("div");
				topBarDiv.style.cssText =
					"background:#202123;overflow-x:auto;display:flex;justify-content:space-between;padding:0 1rem;padding-top:4px;border-radius:8px 8px 0 0";
				const langDiv = document.createElement("div");
				const codeClassNames = code.className.split(" ");
				langDiv.textContent =
					codeClassNames[0] === "hljs" ? codeClassNames[1]?.slice(9) : codeClassNames[0]?.slice(9);
				langDiv.style.cssText = "color:white;margin:4px;font-size:0.75rem";
				const button = document.createElement("button");
				button.textContent = "复制代码";
				button.style.cssText =
					"background:none;font-size:0.75rem;border:none;margin:4px;cursor:pointer;color:#ddd";
				button.addEventListener("click", async () => {
					await navigator.clipboard.writeText(code.innerText);
					button.innerText = "已复制!";
					setTimeout(() => {
						button.innerText = "复制代码";
					}, 1000);
				});
				topBarDiv.appendChild(langDiv);
				topBarDiv.appendChild(button);
				block.prepend(topBarDiv);
			}
		});
	};

	const renderLatex = () => {
		for (const element of document.getElementsByClassName("chat-assistant")) {
			auto_render(element, {
				delimiters: [
					{ left: "$$", right: "$$", display: true },
					{ left: "\\(", right: "\\)", display: true },
					{ left: "\\[", right: "\\]", display: true }
				],
				throwOnError: false
			});
		}
	};

	const sanitizeHtml = (html: string) => DOMPurify.sanitize(html, purifyConfig);

	const stopTtsAudio = () => {
		if (currentTtsAudio) {
			currentTtsAudio.stop();
			currentTtsAudio = null;
		}
		speakingMessageId = "";
	};

	const speakMessage = async (message: any) => {
		if (speakingMessageId === message.id) {
			stopTtsAudio();
			return;
		}
		stopTtsAudio();
		const div = document.createElement("div");
		div.innerHTML = DOMPurify.sanitize(message.content || "");
		const plainText = (div.textContent || "").trim().slice(0, 2000);
		if (!plainText) {
			toast.error("朗读文本为空");
			return;
		}
		speakingMessageId = message.id;
		try {
			currentTtsAudio = await createBrowserTtsPlayback(plainText, {
				rate: $settings.ttsRate ?? 1,
				volume: $settings.ttsVolume ?? 1,
				onEnded: stopTtsAudio
			});
			await currentTtsAudio.play();
		} catch (error: any) {
			stopTtsAudio();
			toast.error(error.message || "语音播放失败");
		}
	};

	const handleCopy = (text: string) => {
		copyToClipboard(text);
		toast.success("复制成功");
	};
	const handleCopyMarkdown = (message: any) => {
		copyToClipboard(
			`**${message.role === "user" ? "用户" : message.model || "AI"}**\n\n${message.content}`
		);
		toast.success("已复制 Markdown");
	};

	const showPreviousMessage = async (message: any) => {
		let messageId: string | null = null;
		if (message.parentId !== null) {
			const siblings = history.messages[message.parentId]?.childrenIds;
			if (!siblings?.length) return;
			messageId = siblings[Math.max(siblings.indexOf(message.id) - 1, 0)];
		} else {
			const childrenIds = Object.values(history.messages)
				.filter((m: any) => m.parentId === null)
				.map((m: any) => m.id);
			messageId = childrenIds[Math.max(childrenIds.indexOf(message.id) - 1, 0)];
		}
		if (messageId && message.id !== messageId) {
			let msgId = messageId;
			while (history.messages[msgId]?.childrenIds?.length) {
				msgId = history.messages[msgId].childrenIds.at(-1);
			}
			history.currentId = msgId;
		}
		await tick();
		await onBranchNavigate();
		setTimeout(() => {
			scrollToBottom();
		}, 100);
	};

	const showNextMessage = async (message: any) => {
		let messageId: string | null = null;
		if (message.parentId !== null) {
			const siblings = history.messages[message.parentId]?.childrenIds;
			if (!siblings?.length) return;
			messageId = siblings[Math.min(siblings.indexOf(message.id) + 1, siblings.length - 1)];
		} else {
			const childrenIds = Object.values(history.messages)
				.filter((m: any) => m.parentId === null)
				.map((m: any) => m.id);
			messageId =
				childrenIds[Math.min(childrenIds.indexOf(message.id) + 1, childrenIds.length - 1)];
		}
		if (messageId && message.id !== messageId) {
			let msgId = messageId;
			while (history.messages[msgId]?.childrenIds?.length) {
				msgId = history.messages[msgId].childrenIds.at(-1);
			}
			history.currentId = msgId;
		}
		await tick();
		await onBranchNavigate();
		setTimeout(() => {
			scrollToBottom();
		}, 100);
	};

	const formatTime = (ts: number | string) => {
		if (!ts) return "";
		let d: Date;
		if (typeof ts === "string" && ts.includes(" ") && !ts.includes("T")) {
			// Safari 不支持 'YYYY-MM-DD HH:MM:SS' 格式，转为 ISO
			d = new Date(ts.replace(" ", "T"));
		} else {
			d = new Date(ts);
		}
		if (isNaN(d.getTime())) return "";
		const pad = (n: number) => String(n).padStart(2, "0");
		return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(
			d.getHours()
		)}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
	};

	onDestroy(() => {
		stopTtsAudio();
	});

	$: streamingMessage = messages.find((m: any) => m.role === "assistant" && !m.done && !m.error);
	$: canSend = prompt.trim() !== "" || uploadingFiles.length > 0;
	$: sendBtnClass = `px-3.5 py-2 rounded-full text-sm font-medium transition flex items-center gap-1.5 ${
		canSend
			? "bg-rose-500 text-white shadow-sm shadow-rose-900/15 hover:bg-rose-600 dark:hover:bg-rose-400"
			: "text-gray-400 bg-gray-100 dark:bg-gray-800 dark:text-gray-500"
	}`;

	async function handleWelcomeSend() {
		if (!canSend) return;
		uploadingFiles = await ensureFilesParsed(uploadingFiles);
		await submitPrompt(prompt.trim());
	}

	function handleWelcomeFile(e: Event) {
		const target = e.target as HTMLInputElement;
		const files = target.files;
		if (!files) return;
		for (const file of files) {
			if (file.size > 10 * 1024 * 1024) {
				toast.error("文件过大（最大 10MB）");
				continue;
			}
			toast("正在上传文件");
			const reader = new FileReader();
			reader.onload = async () => {
				const uploadedFile: UploadingFile = {
					name: file.name,
					data: reader.result as string,
					type: file.type,
					parseStatus: file.type.startsWith("image/") ? "done" : "pending"
				};
				uploadingFiles = [...uploadingFiles, uploadedFile];
				toast.success("已上传文件");
				if (!isImageFile(uploadedFile)) {
					const parsed = await parseUploadedFile(uploadedFile);
					uploadingFiles = uploadingFiles.map((item) =>
						item === uploadedFile ? parsed : item
					);
				}
			};
			reader.readAsDataURL(file);
		}
		target.value = "";
	}

	const stepStatusLabel = (status: string) => {
		if (status === "running") return "进行中";
		if (status === "done") return "已完成";
		if (status === "error") return "失败";
		if (status === "pending") return "等待中";
		return status;
	};

	const traceStatusLabel = (message: any) => {
		const steps: any[] = message.agentTrace || [];
		const waiting = steps.find((step) => step.approval === "pending");
		if (waiting) return `等待确认：${waiting.title}`;
		const running = steps.find((step) => step.status === "running");
		if (running) return `正在执行：${running.title}`;
		const pending = steps.find((step) => step.status === "pending");
		if (pending) return pending.title;
		const errors = steps.filter((step) => step.status === "error").length;
		if (errors > 0) return `有 ${errors} 个步骤失败`;
		return "已完成全部步骤";
	};

	const streamingStatusLabel = (message: any) => {
		const traceSteps: any[] = message.agentTrace || [];
		const waitingApproval = traceSteps.find((step) => step.approval === "pending");
		if (waitingApproval) return `等待确认：${waitingApproval.title}`;
		const running = traceSteps.find((step) => step.status === "running");
		if (running) return `正在执行：${running.title}`;
		const pendingTool = (message.deepseekTools || []).find(
			(tool: any) => !tool.status || tool.status === "running" || tool.status === "pending"
		);
		if (pendingTool) return `正在${describeDeepSeekTool(pendingTool)}…`;
		if (message.reasoning && !message.content) return "正在深度思考…";
		if (/deepseek/i.test(String(message.model || "")) && !message.content) return "正在思考…";
		return "正在生成回复…";
	};

	const isDeepSeekMessage = (message: any) => /deepseek/i.test(String(message.model || ""));

	const isMessageStreaming = (message: any) =>
		message.id === streamingMessage?.id && !message.done && !message.error;

	const reasoningPanelLabel = (message: any) => {
		if (isMessageStreaming(message) && !message.content) return "正在思考…";
		if (isMessageStreaming(message) && message.content) return "已完成思考";
		return "深度思考";
	};

	const deepseekToolsSummary = (tools: any[] = []) => {
		const counts = new Map<string, number>();
		for (const tool of tools) {
			const label = describeDeepSeekTool(tool);
			counts.set(label, (counts.get(label) || 0) + 1);
		}
		return Array.from(counts.entries())
			.map(([label, count]) => (count > 1 ? `${label} × ${count}` : label))
			.join(" · ");
	};

	const deepseekToolPending = (tools: any[] = []) =>
		tools.some((tool) => !tool.status || tool.status === "running" || tool.status === "pending");

	const deepseekToolStatusLabel = (tool: any) => {
		if (tool.status === "completed") return "已完成";
		if (tool.status === "failed") return "失败";
		return "进行中";
	};

	const formatTokenCount = (value: number) => {
		if (value >= 1000000) return `${(value / 1000000).toFixed(1)}M`;
		if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
		return String(value);
	};

	const formatDeepSeekUsage = (usage: any) => {
		if (!usage) return "";
		const parts: string[] = [];
		if (typeof usage.prompt_tokens === "number") parts.push(`输入 ${formatTokenCount(usage.prompt_tokens)}`);
		if (typeof usage.completion_tokens === "number")
			parts.push(`输出 ${formatTokenCount(usage.completion_tokens)}`);
		if (
			typeof usage.cache_hit_tokens === "number" &&
			typeof usage.prompt_tokens === "number" &&
			usage.prompt_tokens > 0 &&
			usage.cache_hit_tokens > 0
		) {
			parts.push(`缓存 ${Math.round((usage.cache_hit_tokens / usage.prompt_tokens) * 100)}%`);
		}
		return parts.join(" · ");
	};

	const deepSeekUsageTitle = (usage: any) => {
		if (!usage) return "";
		const lines = [
			`输入 tokens：${usage.prompt_tokens ?? "-"}`,
			`输出 tokens：${usage.completion_tokens ?? "-"}`
		];
		if (typeof usage.cache_hit_tokens === "number")
			lines.push(`缓存命中：${usage.cache_hit_tokens}`);
		if (typeof usage.reasoning_tokens === "number")
			lines.push(`推理 tokens：${usage.reasoning_tokens}`);
		if (usage.search_requests) lines.push(`联网搜索：${usage.search_requests} 次`);
		if (usage.fetch_requests) lines.push(`网页抓取：${usage.fetch_requests} 次`);
		return lines.join("\n");
	};

	const safeExternalUrl = (url: unknown) =>
		typeof url === "string" && /^https?:\/\//i.test(url) ? url : "";

	const displayModel = (message: any) => {
		const model = message.model || selectedModels?.[0] || "未知";
		return String(model).replace(/\s*·\s*Agent\s*$/i, "");
	};

	const siblingInfo = (message: any) => {
		if (!message.parentId) return null;
		const ids: string[] = history.messages[message.parentId]?.childrenIds || [];
		if (ids.length <= 1) return null;
		const index = ids.indexOf(message.id);
		if (index < 0) return null;
		return { index, total: ids.length };
	};
</script>

{#if messages.length === 0}
	<div class="mx-auto flex min-h-full w-full max-w-2xl flex-col items-center justify-center px-1 py-10">
		<!-- 品牌与问候 -->
		<div class="mb-7 flex flex-col items-center text-center">
			<BrandMark size={52} className="mb-4 shadow-soft" />
			<h1 class="text-2xl font-semibold tracking-tight text-gray-900 dark:text-gray-50 sm:text-[28px]">
				{greeting}，我是 {$settings.systemName || "小愈"}
			</h1>
			<p class="mt-2 text-sm text-gray-500 dark:text-gray-400">
				这里是一个安静的角落，想说什么都可以慢慢来。
			</p>
		</div>

		<!-- 今日心情 -->
		<div
			class="mb-5 flex flex-wrap items-center justify-center gap-1.5 rounded-2xl border border-rose-100/70 bg-white/70 px-4 py-2.5 shadow-soft backdrop-blur-sm dark:border-gray-800 dark:bg-gray-900/60 dark:shadow-none"
		>
			<span class="mr-1 text-xs font-medium text-gray-500 dark:text-gray-400"
				>今天感觉怎么样？</span
			>
			{#each moodOptions as mood}
				{@const active = todayMood?.mood === mood.label}
				<button
					class="flex h-9 w-9 items-center justify-center rounded-full text-lg transition hover:bg-rose-50 dark:hover:bg-gray-800 {active
						? 'bg-rose-100 ring-2 ring-rose-300 dark:bg-rose-500/20 dark:ring-rose-400/60'
						: ''}"
					title={mood.label}
					aria-label={mood.label}
					aria-pressed={active}
					on:click={async () => {
						const date = localDateString();
						toast.success(`已记录心情：${mood.emoji} ${mood.label}`);
						const entry = { date, mood: mood.label, score: mood.score };
						moodHistory.update((h) => [...h.filter((e) => e.date !== date), entry]);
						const token = JSON.parse(localStorage.getItem("user") ?? "{}").token;
						fetch("/api/user/mood-history", {
							method: "POST",
							headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
							body: JSON.stringify(entry)
						}).catch(() => {});
					}}
				>
					{mood.emoji}
				</button>
			{/each}
			{#if todayMood}
				<span class="ml-1 text-xs text-rose-600 dark:text-rose-300">已记录 {todayMood.mood}</span>
			{/if}
		</div>

		<!-- 输入框 -->
		<div class="mb-6 w-full max-w-2xl">
			<div
				class="rounded-2xl border border-gray-200/80 bg-white/95 shadow-soft transition-colors focus-within:border-rose-300 focus-within:ring-4 focus-within:ring-rose-100/60 dark:border-gray-800 dark:bg-gray-900/95 dark:shadow-none dark:focus-within:border-rose-500/50 dark:focus-within:ring-rose-500/10"
			>
				<!-- 上传文件预览 -->
				{#if uploadingFiles.length > 0}
					<div class="flex flex-wrap gap-2 px-4 pt-3">
						{#each uploadingFiles as file, i}
							<div class="relative group">
								{#if file.type.startsWith("image/")}
									<img
										src={file.data}
										alt={file.name}
										class="h-14 w-14 rounded-xl border border-gray-200/70 object-cover dark:border-gray-700"
									/>
								{:else}
									<div
										class="flex h-14 max-w-[120px] flex-col justify-center rounded-xl border border-rose-100 bg-[#fbf7f6] px-3 text-xs text-gray-500 dark:border-gray-700 dark:bg-gray-950"
									>
										<span class="truncate">{file.name}</span>
										{#if file.parseStatus === "pending"}
											<span class="text-[10px] text-rose-500 mt-0.5">解析中</span>
										{:else if file.parseStatus === "done" && file.text}
											<span class="text-[10px] text-green-500 mt-0.5">已解析</span>
										{:else if file.parseStatus === "error"}
											<span class="text-[10px] text-red-500 mt-0.5">解析失败</span>
										{/if}
									</div>
								{/if}
								<button
									class="absolute -top-1.5 -right-1.5 w-5 h-5 bg-red-500 text-white rounded-full text-xs flex items-center justify-center opacity-0 group-hover:opacity-100 transition"
									on:click={() => (uploadingFiles = uploadingFiles.filter((_, j) => j !== i))}
									>×</button
								>
							</div>
						{/each}
					</div>
				{/if}
				<textarea
					id="chat-textarea"
					class="w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[0.9375rem] leading-relaxed text-gray-800 outline-none placeholder-gray-400 dark:text-gray-200 dark:placeholder-gray-500"
					placeholder="给 {$settings.systemName || '情感疗愈伴侣'} 发送消息"
					rows="2"
					bind:value={prompt}
					on:keydown={(e) => {
						if (e.isComposing || e.keyCode === 229) return;
						if (e.key === "Enter" && !e.shiftKey) {
							e.preventDefault();
							handleWelcomeSend();
						}
					}}
				/>
				<div
					class="flex flex-col gap-2 px-3 pb-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
				>
					<div class="flex w-full items-center justify-start gap-1 sm:w-auto">
						<button
							class="ui-icon-btn text-gray-400 hover:text-rose-500"
							title="上传文件"
							on:click={() => document.getElementById("msg-upload")?.click()}
						>
							<svg
								xmlns="http://www.w3.org/2000/svg"
								class="w-5 h-5"
								fill="none"
								viewBox="0 0 24 24"
								stroke="currentColor"
								stroke-width="2"
							>
								<path
									stroke-linecap="round"
									stroke-linejoin="round"
									d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13"
								/></svg
							>
						</button>
						<input
							type="file"
							id="msg-upload"
							accept="image/*,.txt,.md,.csv,.pdf,.doc,.docx,.xls,.xlsx,.pptx"
							multiple
							class="hidden"
							on:change={handleWelcomeFile}
						/>
						<button
							class="ui-icon-btn text-gray-400 hover:text-rose-500"
							title="语音输入"
							on:click={() => toast("语音输入请使用底部输入框")}
						>
							<svg
								xmlns="http://www.w3.org/2000/svg"
								viewBox="0 0 20 20"
								fill="currentColor"
								class="w-5 h-5"
							>
								<path d="M7 4a3 3 0 016 0v4a3 3 0 01-6 0V4z" />
								<path
									fill-rule="evenodd"
									d="M5.5 9.643a.75.75 0 00-1.5 0c0 3.147 2.626 5.75 5.925 5.986a.375.375 0 01.15.728A6.252 6.252 0 004.75 10a.75.75 0 00-1.5 0 7.75 7.75 0 005.5 7.448V18.5h-2a.75.75 0 000 1.5h5a.75.75 0 000-1.5h-2v-1.052a7.749 7.749 0 005.5-7.448.75.75 0 00-1.5 0A6.25 6.25 0 017.5 15.75a.375.375 0 01-.15-.728c3.299-.236 5.925-2.84 5.925-5.986a.75.75 0 00-1.5 0C11.775 12.687 9.197 15 10 15A4.75 4.75 0 015.5 9.643z"
									clip-rule="evenodd"
								/></svg
							>
						</button>
					</div>
					<div
						class="flex w-full min-w-0 flex-wrap items-center justify-start gap-1 sm:flex-1 sm:justify-end"
					>
						<div
							class="flex flex-shrink-0 items-center rounded-full bg-gray-100/90 p-0.5 text-xs dark:bg-gray-800"
							title="切换聊天模式"
							role="group"
							aria-label="切换聊天模式"
						>
							<button
								type="button"
								class="h-7 rounded-full px-3 whitespace-nowrap transition {agentMode
									? 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
									: 'bg-white text-rose-700 shadow-sm ring-1 ring-rose-100 dark:bg-gray-700 dark:text-rose-200 dark:ring-0'}"
								aria-pressed={!agentMode}
								on:click={() => (agentMode = false)}
							>
								聊天
							</button>
							<button
								type="button"
								class="h-7 rounded-full px-3 whitespace-nowrap transition {agentMode
									? 'bg-white text-rose-700 shadow-sm ring-1 ring-rose-100 dark:bg-gray-700 dark:text-rose-200 dark:ring-0'
									: 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'}"
								aria-pressed={agentMode}
								on:click={() => (agentMode = true)}
							>
								Agent
							</button>
						</div>
						<KnowledgeBaseSelector bind:selectedKbId={kbId} />
						<ModelSelector bind:selectedModels compact={true} />
						<button
							class={sendBtnClass}
							type="button"
							disabled={!canSend}
							on:click={handleWelcomeSend}
						>
							<svg
								xmlns="http://www.w3.org/2000/svg"
								viewBox="0 0 20 20"
								fill="currentColor"
								class="w-4 h-4"
							>
								<path
									fill-rule="evenodd"
									d="M10 17a.75.75 0 01-.75-.75V5.612L5.29 9.77a.75.75 0 01-1.08-1.04l5.25-5.5a.75.75 0 011.08 0l5.25 5.5a.75.75 0 11-1.08 1.04l-3.96-4.158V16.25A.75.75 0 0110 17z"
									clip-rule="evenodd"
								/>
							</svg>
							发送
						</button>
					</div>
				</div>
			</div>
		</div>

		<!-- 话题列表 -->
		<div class="mb-7 grid w-full max-w-2xl grid-cols-2 gap-2.5 sm:grid-cols-3">
			{#each suggestedTopics as topic}
				<button
					class="group flex min-w-0 items-center gap-2.5 rounded-2xl border border-rose-100/70 bg-white/70 px-3.5 py-3 text-left shadow-soft backdrop-blur-sm transition hover:-translate-y-0.5 hover:border-rose-200 hover:bg-white dark:border-gray-800 dark:bg-gray-900/60 dark:shadow-none dark:hover:border-gray-700 dark:hover:bg-gray-800"
					on:click={() => {
						if ($settings.topicDirectSend) {
							submitPrompt(topic.text);
						} else {
							fillPrompt(topic.text);
						}
					}}
				>
					<span class="flex-shrink-0 text-base">{topic.emoji}</span>
					<span
						class="truncate text-xs leading-snug text-gray-600 group-hover:text-gray-800 dark:text-gray-400 dark:group-hover:text-gray-200"
						>{topic.text}</span
					>
				</button>
			{/each}
		</div>
	</div>
{:else}
	<div class="mx-auto flex w-full max-w-3xl flex-col gap-7 px-4 pb-8 pt-6 sm:px-6">
		{#each messages as message}
			{@const isAgent = Boolean(message.agentTrace?.length || message.model?.includes("· Agent"))}
			{@const sib = siblingInfo(message)}
			{#if message.role === "user"}
				<div class="group flex flex-col items-end gap-1.5">
					<div
						class="chat-user w-fit max-w-[88%] rounded-3xl rounded-br-md bg-rose-100/80 px-4 py-2.5 text-[0.9375rem] leading-relaxed text-gray-800 shadow-soft dark:bg-rose-500/15 dark:text-rose-50 dark:shadow-none sm:max-w-[78%]"
					>
						{#if message.images?.length}
							<div class="mb-2 flex flex-wrap gap-1.5">
								{#each message.images as img}
									<img src={img} alt="上传图片" class="max-h-56 rounded-2xl object-cover" />
								{/each}
							</div>
						{/if}
						{#if message.files?.length}
							<div class="mb-2 flex flex-wrap gap-1.5">
								{#each message.files as file}
									<div
										class="flex items-center gap-1.5 rounded-full border border-rose-100/70 bg-white/60 px-2.5 py-1 text-xs text-rose-800 dark:border-rose-500/20 dark:bg-white/5 dark:text-rose-100"
									>
										<svg
											xmlns="http://www.w3.org/2000/svg"
											class="h-3.5 w-3.5 flex-shrink-0"
											viewBox="0 0 20 20"
											fill="currentColor"
											><path
												fill-rule="evenodd"
												d="M4 4a2 2 0 012-2h4.586A2 2 0 0112 2.586L15.414 6A2 2 0 0116 7.414V16a2 2 0 01-2 2H6a2 2 0 01-2-2V4z"
												clip-rule="evenodd"
											/></svg
										>
										<span class="max-w-[160px] truncate">{file.name}</span>
									</div>
								{/each}
							</div>
						{/if}
						{#if editingMessageId === message.id}
							<textarea
								class="w-full min-w-[220px] resize-none rounded-xl bg-white/70 p-2.5 text-sm text-gray-800 outline-none ring-1 ring-rose-200/70 dark:bg-gray-900/60 dark:text-gray-100 dark:ring-gray-700"
								rows="3"
								bind:value={editContent}
							/>
							<div class="mt-2 flex justify-end gap-2">
								<button
									class="rounded-lg px-2.5 py-1 text-xs text-gray-500 transition hover:bg-white/70 hover:text-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
									on:click={() => {
										editingMessageId = null;
									}}>取消</button
								>
								<button
									class="rounded-lg bg-rose-500 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-rose-600"
									on:click={async () => {
										if (editContent.trim()) {
											await editMessage(message.id, editContent.trim());
											editingMessageId = null;
										}
									}}>保存</button
								>
							</div>
						{:else}
							{@html sanitizeHtml(marked(message.content))}
						{/if}
					</div>
					<div
						class="flex items-center gap-1 pr-1 text-[11px] text-gray-400 transition sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 dark:text-gray-500"
					>
						{#if message.timestamp}
							<span class="px-1">{formatTime(message.timestamp)}</span>
						{/if}
						{#if !message.error}
							<button
								class="flex h-7 w-7 items-center justify-center rounded-lg text-gray-400 transition hover:bg-rose-50 hover:text-rose-500 dark:hover:bg-gray-800 dark:hover:text-rose-300"
								on:click={() => {
									editingMessageId = message.id;
									editContent = message.content;
								}}
								title="编辑消息"
								aria-label="编辑消息"
							>
								<svg
									xmlns="http://www.w3.org/2000/svg"
									class="h-3.5 w-3.5"
									viewBox="0 0 20 20"
									fill="currentColor"
								>
									<path
										d="M13.586 3.586a2 2 0 112.828 2.828l-.793.793-2.828-2.828.793-.793zM11.379 5.793L3 14.172V17h2.828l8.38-8.379-2.83-2.828z"
									/>
								</svg>
							</button>
							<button
								class="flex h-7 w-7 items-center justify-center rounded-lg text-gray-400 transition hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-900/30"
								on:click={async () => {
									await deleteMessage(message.id);
									toast.success("消息已删除");
								}}
								title="删除消息"
								aria-label="删除消息"
							>
								<svg
									xmlns="http://www.w3.org/2000/svg"
									class="h-3.5 w-3.5"
									viewBox="0 0 20 20"
									fill="currentColor"
								>
									<path
										fill-rule="evenodd"
										d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v6a1 1 0 102 0V8a1 1 0 00-1-1z"
										clip-rule="evenodd"
									/>
								</svg>
							</button>
						{/if}
					</div>
				</div>
			{:else}
				<div class="group flex items-start gap-3">
					<div
						class="mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center overflow-hidden rounded-full ring-1 ring-rose-100/80 shadow-soft dark:ring-gray-800 dark:shadow-none"
					>
						{#if $user?.system_avatar}
							<img
								src={$user.system_avatar}
								alt={$settings.systemName || "小愈"}
								class="h-full w-full object-cover"
							/>
						{:else}
							<BrandMark size={32} />
						{/if}
					</div>

					<div class="min-w-0 flex-1">
						<div class="mb-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
							<span class="text-sm font-semibold text-gray-900 dark:text-gray-100">
								{$settings.systemName || "小愈"}
							</span>
							{#if isAgent}
								<span
									class="inline-flex items-center rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-600 ring-1 ring-rose-100/80 dark:bg-rose-500/10 dark:text-rose-300 dark:ring-0"
								>
									Agent
								</span>
							{/if}
							<span
								class="max-w-[55%] truncate text-[11px] text-gray-400 dark:text-gray-500"
								title={displayModel(message)}
							>
								{displayModel(message)}
							</span>
						</div>

						{#if message.agentTrace?.length}
							{@const doneCount = message.agentTrace.filter((step) => step.status === "done").length}
							{@const hasError = message.agentTrace.some((step) => step.status === "error")}
							{@const isRunning = message.agentTrace.some(
								(step) => step.status === "running" || step.status === "pending"
							)}
							<details
								class="group/trace mb-3 overflow-hidden rounded-2xl border border-rose-100/70 bg-white/65 shadow-soft backdrop-blur-sm dark:border-gray-800 dark:bg-gray-900/50 dark:shadow-none"
								open={message.id === streamingMessage?.id}
							>
								<summary
									class="flex cursor-pointer list-none items-center gap-2.5 px-3.5 py-2.5 text-xs [&::-webkit-details-marker]:hidden"
								>
									{#if isRunning}
										<span
											class="h-4 w-4 flex-shrink-0 animate-spin rounded-full border-2 border-rose-200 border-t-rose-500 dark:border-rose-500/30 dark:border-t-rose-300"
										/>
									{:else if hasError}
										<span
											class="flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-full bg-red-100 text-red-500 dark:bg-red-900/40 dark:text-red-300"
										>
											<svg
												xmlns="http://www.w3.org/2000/svg"
												viewBox="0 0 20 20"
												fill="currentColor"
												class="h-3 w-3"
											>
												<path
													fill-rule="evenodd"
													d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495zM10 5a.75.75 0 01.75.75v3.5a.75.75 0 01-1.5 0v-3.5A.75.75 0 0110 5zm0 9a1 1 0 100-2 1 1 0 000 2z"
													clip-rule="evenodd"
												/>
											</svg>
										</span>
									{:else}
										<span
											class="flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-full bg-sage-100 text-sage-600 dark:bg-sage-500/20 dark:text-sage-300"
										>
											<svg
												xmlns="http://www.w3.org/2000/svg"
												viewBox="0 0 20 20"
												fill="currentColor"
												class="h-3 w-3"
											>
												<path
													fill-rule="evenodd"
													d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z"
													clip-rule="evenodd"
												/>
											</svg>
										</span>
									{/if}
									<span class="flex-shrink-0 font-medium text-gray-700 dark:text-gray-200">
										Agent 执行过程
									</span>
									<span class="flex-shrink-0 rounded-full bg-gray-100/80 px-1.5 py-0.5 text-[10px] text-gray-500 dark:bg-gray-800 dark:text-gray-400">
										{doneCount}/{message.agentTrace.length}
									</span>
									<span
										class="min-w-0 flex-1 truncate text-gray-400 dark:text-gray-500"
										title={traceStatusLabel(message)}
									>
										{traceStatusLabel(message)}
									</span>
									<svg
										xmlns="http://www.w3.org/2000/svg"
										viewBox="0 0 20 20"
										fill="currentColor"
										class="h-4 w-4 flex-shrink-0 text-gray-400 transition-transform group-open/trace:rotate-180"
									>
										<path
											fill-rule="evenodd"
											d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
											clip-rule="evenodd"
										/>
									</svg>
								</summary>
								<div class="border-t border-rose-100/60 px-3.5 py-3 dark:border-gray-800">
									<div
										class="relative space-y-3 before:absolute before:bottom-2 before:left-[7px] before:top-2 before:w-px before:bg-rose-100 dark:before:bg-gray-800"
									>
										{#each message.agentTrace as step}
											<div class="relative flex gap-3">
												<span
													class="relative z-10 mt-0.5 flex h-[15px] w-[15px] flex-shrink-0 items-center justify-center rounded-full ring-4 ring-[var(--ui-canvas)]"
												>
													{#if step.status === "running"}
														<span
															class="h-[11px] w-[11px] animate-spin rounded-full border-2 border-rose-200 border-t-rose-500 dark:border-rose-500/30 dark:border-t-rose-300"
														/>
													{:else if step.status === "done"}
														<span
															class="flex h-[11px] w-[11px] items-center justify-center rounded-full bg-sage-500 text-white dark:bg-sage-400"
														>
															<svg
																xmlns="http://www.w3.org/2000/svg"
																viewBox="0 0 20 20"
																fill="currentColor"
																class="h-2 w-2"
															>
																<path
																	fill-rule="evenodd"
																	d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z"
																	clip-rule="evenodd"
																/>
															</svg>
														</span>
													{:else if step.status === "error"}
														<span
															class="flex h-[11px] w-[11px] items-center justify-center rounded-full bg-red-500 text-white"
														>
															<svg
																xmlns="http://www.w3.org/2000/svg"
																viewBox="0 0 20 20"
																fill="currentColor"
																class="h-2 w-2"
															>
																<path
																	d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z"
																/>
															</svg>
														</span>
													{:else}
														<span class="h-[11px] w-[11px] rounded-full bg-gray-300 dark:bg-gray-600" />
													{/if}
												</span>
												<div class="min-w-0 flex-1 pb-0.5">
													<div class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
														<span
															class="text-xs font-medium {step.status === 'error'
																? 'text-red-500 dark:text-red-400'
																: step.status === 'running'
																? 'text-rose-600 dark:text-rose-300'
																: 'text-gray-700 dark:text-gray-200'}"
														>
															{step.title}
														</span>
														<span
															class="rounded-full px-1.5 py-0.5 text-[10px] {step.approval === 'pending'
																? 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300'
																: step.approval === 'denied' && step.status === 'done'
																? 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400'
																: step.status === 'error'
																? 'bg-red-50 text-red-500 dark:bg-red-900/30 dark:text-red-300'
																: step.status === 'running'
																? 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300'
																: step.status === 'done'
																? 'bg-sage-50 text-sage-600 dark:bg-sage-500/15 dark:text-sage-300'
																: 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400'}"
														>
															{step.approval === "pending"
																? "等待确认"
																: step.approval === "denied" && step.status === "done"
																? "已拒绝"
																: stepStatusLabel(step.status)}
														</span>
													</div>
													{#if step.summary}
														<p
															class="mt-1 whitespace-pre-line break-words text-xs leading-relaxed text-gray-500 dark:text-gray-400"
														>
															{step.summary}
														</p>
													{/if}
													{#if step.plan?.length}
														<div
															class="mt-2 space-y-1.5 rounded-xl bg-rose-50/50 px-2.5 py-2 dark:bg-gray-800/50"
														>
															{#each step.plan as item}
																<div class="flex items-start gap-2 text-xs">
																	<span
																		class="mt-0.5 flex h-3.5 w-3.5 flex-shrink-0 items-center justify-center rounded-full {item.status ===
																		'completed'
																			? 'bg-sage-500 text-white dark:bg-sage-400'
																			: item.status === 'in_progress'
																			? 'border-2 border-rose-300 border-t-rose-500 dark:border-rose-500/40 dark:border-t-rose-300'
																			: 'border border-gray-300 dark:border-gray-600'}"
																	>
																		{#if item.status === "completed"}
																			<svg
																				xmlns="http://www.w3.org/2000/svg"
																				viewBox="0 0 20 20"
																				fill="currentColor"
																				class="h-2.5 w-2.5"
																			>
																				<path
																					fill-rule="evenodd"
																					d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z"
																					clip-rule="evenodd"
																				/>
																			</svg>
																		{/if}
																	</span>
																	<span
																		class={item.status === "completed"
																			? "text-gray-400 line-through dark:text-gray-500"
																			: item.status === "in_progress"
																			? "font-medium text-rose-600 dark:text-rose-300"
																			: "text-gray-600 dark:text-gray-300"}
																	>
																		{item.content}
																	</span>
																</div>
															{/each}
														</div>
													{/if}
													{#if step.approval === "pending"}
														<div
															class="mt-2 rounded-xl border border-rose-200/80 bg-rose-50/70 px-3 py-2.5 dark:border-rose-500/30 dark:bg-rose-500/10"
														>
															<div class="text-[11px] font-medium text-rose-700 dark:text-rose-300">
																需要你的确认后才会执行
															</div>
															{#if step.approvalDetail}
																<pre
																	class="mt-1.5 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-white/80 px-2 py-1.5 font-sans text-[11px] text-gray-600 dark:bg-gray-900/70 dark:text-gray-300">{step.approvalDetail}</pre>
															{/if}
															<div class="mt-2 flex flex-wrap gap-2">
																<button
																	class="ui-btn-primary min-h-[32px] px-3 py-1 text-xs"
																	on:click={() => onAgentApproval(step.id, true)}
																>
																	允许执行
																</button>
																<button
																	class="ui-btn-secondary min-h-[32px] px-3 py-1 text-xs"
																	on:click={() => onAgentApproval(step.id, false)}
																>
																	拒绝
																</button>
															</div>
														</div>
													{/if}
													{#if step.sources?.length}
														<div class="mt-1.5 flex flex-wrap gap-1.5">
															{#each step.sources as source}
																{#if source.url}
																	<a
																		class="inline-flex max-w-full items-center gap-1 rounded-full border border-rose-100/80 bg-white/80 px-2 py-0.5 text-[11px] text-rose-600 no-underline transition hover:border-rose-200 hover:text-rose-700 dark:border-gray-700 dark:bg-gray-800/70 dark:text-rose-300"
																		href={source.url}
																		target="_blank"
																		rel="noreferrer"
																	>
																		<span class="truncate">{source.title}</span>
																	</a>
																{:else}
																	<span
																		class="inline-flex max-w-full items-center rounded-full bg-gray-100/80 px-2 py-0.5 text-[11px] text-gray-500 dark:bg-gray-800 dark:text-gray-400"
																		>{source.title}</span
																	>
																{/if}
															{/each}
														</div>
													{/if}
												</div>
											</div>
										{/each}
									</div>
								</div>
							</details>
						{/if}

						{#if message.deepseekTools?.length}
							{@const toolPending = deepseekToolPending(message.deepseekTools)}
							<details
								class="group/tools mb-3 overflow-hidden rounded-2xl border border-rose-100/70 bg-white/65 shadow-soft backdrop-blur-sm dark:border-gray-800 dark:bg-gray-900/50 dark:shadow-none"
								open={isMessageStreaming(message) && !message.content}
							>
								<summary
									class="flex cursor-pointer list-none items-center gap-2.5 px-3.5 py-2.5 text-xs [&::-webkit-details-marker]:hidden"
								>
									{#if toolPending}
										<span
											class="h-4 w-4 flex-shrink-0 animate-spin rounded-full border-2 border-rose-200 border-t-rose-500 dark:border-rose-500/30 dark:border-t-rose-300"
										/>
									{:else}
										<span
											class="flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-full bg-rose-100 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300"
										>
											<svg
												xmlns="http://www.w3.org/2000/svg"
												viewBox="0 0 20 20"
												fill="currentColor"
												class="h-3 w-3"
											>
												<path
													fill-rule="evenodd"
													d="M9 4.5a.75.75 0 01.721.544l.813 2.846a3.75 3.75 0 002.576 2.576l2.846.813a.75.75 0 010 1.442l-2.846.813a3.75 3.75 0 00-2.576 2.576l-.813 2.846a.75.75 0 01-1.442 0l-.813-2.846a3.75 3.75 0 00-2.576-2.576l-2.846-.813a.75.75 0 010-1.442l2.846-.813a3.75 3.75 0 002.576-2.576l.813-2.846A.75.75 0 019 4.5z"
													clip-rule="evenodd"
												/>
											</svg>
										</span>
									{/if}
									<span class="flex-shrink-0 font-medium text-gray-700 dark:text-gray-200">
										DeepSeek 官方工具
									</span>
									<span class="min-w-0 flex-1 truncate text-gray-400 dark:text-gray-500">
										{deepseekToolsSummary(message.deepseekTools)}
									</span>
									<svg
										xmlns="http://www.w3.org/2000/svg"
										viewBox="0 0 20 20"
										fill="currentColor"
										class="h-4 w-4 flex-shrink-0 text-gray-400 transition-transform group-open/tools:rotate-180"
									>
										<path
											fill-rule="evenodd"
											d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
											clip-rule="evenodd"
										/>
									</svg>
								</summary>
								<div class="space-y-2 border-t border-rose-100/60 px-3.5 py-3 dark:border-gray-800">
									{#each message.deepseekTools as tool, toolIndex}
										<div class="rounded-xl bg-rose-50/50 px-3 py-2 dark:bg-gray-800/50">
											<div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
												<span class="font-medium text-gray-700 dark:text-gray-200">
													{describeDeepSeekTool(tool)}
												</span>
												{#if tool.queries?.length}
													<span class="min-w-0 flex-1 truncate text-gray-400">
														{tool.queries.join(" / ")}
													</span>
												{/if}
												{#if tool.url}
													{@const toolUrl = safeExternalUrl(tool.url)}
													{#if toolUrl}
														<a
															class="min-w-0 max-w-full truncate text-rose-600 underline-offset-2 hover:underline dark:text-rose-300"
															href={toolUrl}
															target="_blank"
															rel="noreferrer"
														>
															{tool.page?.title || tool.page?.url || tool.url}
														</a>
													{/if}
												{/if}
												<span
													class="ml-auto flex-shrink-0 rounded-full px-1.5 py-0.5 text-[10px] {tool.status ===
													'failed'
														? 'bg-red-50 text-red-500 dark:bg-red-900/30 dark:text-red-300'
														: tool.status === 'completed'
														? 'bg-sage-50 text-sage-600 dark:bg-sage-500/15 dark:text-sage-300'
														: 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300'}"
												>
													{deepseekToolStatusLabel(tool)}
												</span>
											</div>
											{#if tool.error}
												<div class="mt-1 text-[11px] text-red-500 dark:text-red-400">
													调用失败：{tool.error}
												</div>
											{/if}
											{#if tool.sources?.length}
												<div class="mt-2 space-y-1.5">
													{#each tool.sources.slice(0, 5) as source}
														{@const sourceUrl = safeExternalUrl(source.url)}
														<div class="text-[11px] leading-relaxed">
															{#if sourceUrl}
																<a
																	class="font-medium text-rose-600 underline-offset-2 hover:underline dark:text-rose-300"
																	href={sourceUrl}
																	target="_blank"
																	rel="noreferrer"
																>
																	{source.title || source.url}
																</a>
															{:else}
																<span class="font-medium text-gray-600 dark:text-gray-300">
																	{source.title || "来源"}
																</span>
															{/if}
															{#if source.site_name}
																<span class="ml-1 text-gray-400">· {source.site_name}</span>
															{/if}
															{#if source.snippet}
																<p class="mt-0.5 line-clamp-2 text-gray-500 dark:text-gray-400">
																	{source.snippet}
																</p>
															{/if}
														</div>
													{/each}
												</div>
											{/if}
										</div>
									{/each}
								</div>
							</details>
						{/if}

						{#if message.reasoning}
							<details
								class="group/reason mb-3 overflow-hidden rounded-2xl border border-rose-100/70 bg-rose-50/40 dark:border-gray-800 dark:bg-gray-900/40"
								open={isMessageStreaming(message) && !message.content}
							>
								<summary
									class="flex cursor-pointer list-none items-center gap-2 px-3.5 py-2.5 text-xs text-gray-500 [&::-webkit-details-marker]:hidden dark:text-gray-400"
								>
									{#if isMessageStreaming(message) && !message.content}
										<span
											class="h-3.5 w-3.5 flex-shrink-0 animate-spin rounded-full border-2 border-rose-200 border-t-rose-500 dark:border-rose-500/30 dark:border-t-rose-300"
										/>
									{:else}
										<svg
											xmlns="http://www.w3.org/2000/svg"
											viewBox="0 0 20 20"
											fill="currentColor"
											class="h-3.5 w-3.5 flex-shrink-0 text-rose-400"
										>
											<path
												d="M10 1.5a5.25 5.25 0 00-5.25 5.25c0 1.9.99 3.55 2.48 4.49a2.5 2.5 0 011.27 2.17v.34a.75.75 0 001.5 0v-.34a4 4 0 00-2.04-3.47 3.75 3.75 0 111.61 1.27.75.75 0 10.62 1.36A5.25 5.25 0 1010 1.5z"
											/>
											<path
												d="M8.5 16.5a.75.75 0 01.75-.75h1.5a.75.75 0 010 1.5h-1.5a.75.75 0 01-.75-.75z"
											/>
										</svg>
									{/if}
									<span class="font-medium">{reasoningPanelLabel(message)}</span>
									{#if message.deepseekUsage?.reasoning_tokens}
										<span
											class="rounded-full bg-white/70 px-1.5 py-0.5 text-[10px] text-gray-400 dark:bg-gray-800 dark:text-gray-500"
										>
											{formatTokenCount(message.deepseekUsage.reasoning_tokens)} tokens
										</span>
									{/if}
									<svg
										xmlns="http://www.w3.org/2000/svg"
										viewBox="0 0 20 20"
										fill="currentColor"
										class="ml-auto h-4 w-4 flex-shrink-0 text-gray-400 transition-transform group-open/reason:rotate-180"
									>
										<path
											fill-rule="evenodd"
											d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
											clip-rule="evenodd"
										/>
									</svg>
								</summary>
								<div
									class="max-h-80 overflow-y-auto whitespace-pre-wrap break-words border-t border-rose-100/60 px-3.5 py-3 text-xs leading-relaxed text-gray-500 dark:border-gray-800 dark:text-gray-400"
								>
									{message.reasoning}
								</div>
							</details>
						{/if}

						{#if message.error}
							<div class="chat-assistant break-words text-sm text-red-500 dark:text-red-400">
								{@html sanitizeHtml(marked(message.content))}
							</div>
						{:else}
							<div
								class="chat-assistant break-words text-[0.9375rem] text-gray-800 dark:text-gray-100"
							>
								{@html sanitizeHtml(marked(message.content || " "))}
							</div>
						{/if}

						{#if message.citations?.length}
							<div class="mt-3 flex flex-wrap items-center gap-1.5">
								<span class="text-[11px] font-medium text-gray-400 dark:text-gray-500">
									参考来源
								</span>
								{#each message.citations as citation, citationIndex}
									{@const citationUrl = safeExternalUrl(citation.url)}
									{#if citationUrl}
										<a
											class="inline-flex max-w-[260px] items-center gap-1.5 rounded-full border border-rose-100/80 bg-white/80 px-2 py-0.5 text-[11px] text-rose-600 no-underline transition hover:border-rose-200 hover:text-rose-700 dark:border-gray-700 dark:bg-gray-800/70 dark:text-rose-300"
											href={citationUrl}
											target="_blank"
											rel="noreferrer"
											title={citation.title}
										>
											<span
												class="flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-full bg-rose-50 text-[10px] font-medium text-rose-600 dark:bg-rose-500/15 dark:text-rose-300"
											>
												{citationIndex + 1}
											</span>
											<span class="truncate">{citation.title}</span>
										</a>
									{:else}
										<span
											class="inline-flex max-w-[260px] items-center gap-1.5 rounded-full bg-gray-100/80 px-2 py-0.5 text-[11px] text-gray-500 dark:bg-gray-800 dark:text-gray-400"
										>
											<span
												class="flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-full bg-white text-[10px] font-medium dark:bg-gray-700"
											>
												{citationIndex + 1}
											</span>
											<span class="truncate">{citation.title}</span>
										</span>
									{/if}
								{/each}
							</div>
						{/if}

						{#if message.id === streamingMessage?.id && !message.done && !message.error}
							<div class="mt-2.5 flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
								<span class="flex items-center gap-1">
									<span
										class="inline-block h-1.5 w-1.5 animate-bounce rounded-full bg-rose-400"
										style="animation-delay: 0ms"
									/>
									<span
										class="inline-block h-1.5 w-1.5 animate-bounce rounded-full bg-rose-400"
										style="animation-delay: 150ms"
									/>
									<span
										class="inline-block h-1.5 w-1.5 animate-bounce rounded-full bg-rose-400"
										style="animation-delay: 300ms"
									/>
								</span>
								<span>{streamingStatusLabel(message)}</span>
							</div>
						{/if}

						{#if (message.done || message.error) && !(message.id === streamingMessage?.id && !message.done)}
							<div
								class="mt-2 flex flex-wrap items-center gap-0.5 text-gray-400 transition sm:opacity-70 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 dark:text-gray-500"
							>
								{#if message.content}
									<button
										class="flex h-8 items-center gap-1 rounded-lg px-2 text-xs text-gray-500 transition hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-200"
										on:click={() => handleCopy(message.content)}
									>
										<svg
											xmlns="http://www.w3.org/2000/svg"
											class="h-4 w-4"
											viewBox="0 0 24 24"
											fill="none"
											stroke="currentColor"
											><path
												stroke-linecap="round"
												stroke-linejoin="round"
												stroke-width="2"
												d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3"
											/></svg
										>
										复制
									</button>
									<button
										class="flex h-8 items-center gap-1 rounded-lg px-2 text-xs {speakingMessageId ===
										message.id
											? 'text-rose-500 dark:text-rose-400'
											: 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'} transition hover:bg-gray-100 dark:hover:bg-gray-800"
										on:click={() => speakMessage(message)}
										aria-label={speakingMessageId === message.id ? "停止朗读" : "朗读"}
										title={speakingMessageId === message.id ? "停止朗读" : "朗读"}
									>
										<svg
											xmlns="http://www.w3.org/2000/svg"
											class="h-4 w-4"
											viewBox="0 0 20 20"
											fill="currentColor"
										>
											<path
												fill-rule="evenodd"
												d="M9.383 3.076A1 1 0 0110 4v12a1 1 0 01-1.707.707L4.586 13H2a1 1 0 01-1-1V8a1 1 0 011-1h2.586l3.707-3.707a1 1 0 011.09-.217zM14.657 2.929a1 1 0 011.414 0A9.972 9.972 0 0119 10a9.972 9.972 0 01-2.929 7.071 1 1 0 01-1.414-1.414A7.971 7.971 0 0017 10c0-2.21-.894-4.208-2.343-5.657a1 1 0 010-1.414zm-2.829 2.828a1 1 0 011.415 0A5.983 5.983 0 0115 10a5.984 5.984 0 01-1.757 4.243 1 1 0 01-1.415-1.415A3.984 3.984 0 0013 10a3.983 3.983 0 00-1.172-2.828 1 1 0 010-1.415z"
												clip-rule="evenodd"
											/>
										</svg>
										{speakingMessageId === message.id ? "停止" : "朗读"}
									</button>
									<button
										class="flex h-8 items-center gap-1 rounded-lg px-2 text-xs text-gray-500 transition hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-200"
										on:click={() => handleCopyMarkdown(message)}
										title="复制 Markdown"
									>
										<svg
											xmlns="http://www.w3.org/2000/svg"
											class="h-4 w-4"
											viewBox="0 0 24 24"
											fill="none"
											stroke="currentColor"
											><path
												stroke-linecap="round"
												stroke-linejoin="round"
												stroke-width="2"
												d="M4 6h16M4 12h16m-7 6h7"
											/></svg
										>
										MD
									</button>
								{/if}
								{#if message.done && (!message.error || message.id === messages.at(-1)?.id)}
									<button
										class="flex h-8 items-center gap-1 rounded-lg px-2 text-xs text-gray-500 transition hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-200"
										on:click={() => regenerateResponse()}
										title={message.error ? "使用当前可用模型重新生成" : "重新生成"}
									>
										<svg
											xmlns="http://www.w3.org/2000/svg"
											class="h-4 w-4"
											viewBox="0 0 24 24"
											fill="none"
											stroke="currentColor"
											><path
												stroke-linecap="round"
												stroke-linejoin="round"
												stroke-width="2"
												d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
											/></svg
										>
										{message.error ? "重试" : "重新生成"}
									</button>
								{/if}
								{#if sib && message.done && !message.error}
									<div
										class="ml-1 inline-flex items-center rounded-lg bg-gray-100/70 p-0.5 text-xs dark:bg-gray-800/80"
									>
										<button
											class="flex h-7 w-7 items-center justify-center rounded-md text-gray-500 transition hover:bg-white hover:text-gray-700 disabled:opacity-30 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-gray-200"
											on:click={() => showPreviousMessage(message)}
											disabled={sib.index <= 0}
											title="上一个回复"
											aria-label="上一个回复"
										>
											<svg
												xmlns="http://www.w3.org/2000/svg"
												class="h-4 w-4"
												viewBox="0 0 20 20"
												fill="currentColor"
												><path
													fill-rule="evenodd"
													d="M12.79 5.23a.75.75 0 01-.02 1.06L8.832 10l3.938 3.71a.75.75 0 11-1.04 1.08l-4.5-4.25a.75.75 0 010-1.08l4.5-4.25a.75.75 0 011.06.02z"
													clip-rule="evenodd"
												/></svg
											>
										</button>
										<span class="px-1 text-[11px] text-gray-500 dark:text-gray-400"
											>{sib.index + 1}/{sib.total}</span
										>
										<button
											class="flex h-7 w-7 items-center justify-center rounded-md text-gray-500 transition hover:bg-white hover:text-gray-700 disabled:opacity-30 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-gray-200"
											on:click={() => showNextMessage(message)}
											disabled={sib.index >= sib.total - 1}
											title="下一个回复"
											aria-label="下一个回复"
										>
											<svg
												xmlns="http://www.w3.org/2000/svg"
												class="h-4 w-4"
												viewBox="0 0 20 20"
												fill="currentColor"
												><path
													fill-rule="evenodd"
													d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z"
													clip-rule="evenodd"
												/></svg
											>
										</button>
									</div>
								{/if}
								{#if kbId && isAgent}
									<KnowledgeBaseSelector selectedKbId={kbId} disabled={true} />
								{/if}
								{#if message.done && message.deepseekUsage}
									<span
										class="hidden items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-gray-400 sm:inline-flex dark:text-gray-500"
										title={deepSeekUsageTitle(message.deepseekUsage)}
									>
										{formatDeepSeekUsage(message.deepseekUsage)}
									</span>
								{/if}
								{#if message.done && message.info}
									<button
										id="info-{message.id}"
										class="flex h-8 items-center gap-1 rounded-lg px-2 text-xs text-gray-400 transition hover:bg-gray-100 hover:text-gray-600 dark:text-gray-500 dark:hover:bg-gray-800 dark:hover:text-gray-300"
									>
										{Math.round(
											((message.info.eval_count ?? 0) / (message.info.eval_duration / 1000000000)) *
												100
										) / 100} token/s
									</button>
								{/if}
								{#if message.timestamp}
									<span class="ml-auto hidden pl-2 text-[11px] text-gray-400 dark:text-gray-500 sm:inline">
										{formatTime(message.timestamp)}
									</span>
								{/if}
							</div>
						{/if}
					</div>
				</div>
			{/if}
		{/each}
	</div>
{/if}
