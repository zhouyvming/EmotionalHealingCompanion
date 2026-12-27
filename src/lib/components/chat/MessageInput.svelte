<script lang="ts">
	import toast from "svelte-french-toast";
	import { onDestroy, onMount } from "svelte";
	import ModelSelector from "./ModelSelector.svelte";
	import KnowledgeBaseSelector from "./KnowledgeBaseSelector.svelte";
	import {
		ensureFilesParsed,
		isImageFile,
		parseUploadedFile,
		type UploadingFile
	} from "$lib/client/fileParser";

	export let submitPrompt: Function;
	export let stopResponse: Function;
	export let selectedModels = [""];

	export let autoScroll = true;
	export let prompt = "";
	export let messages = [];
	export let uploadingFiles: UploadingFile[] = [];
	export let kbId = "";
	export let agentMode = false;
	export let onScrollToBottom: () => void = () => {};

	// 语音输入
	let recording = false;
	let recognition: any = null;

	function toggleVoice() {
		const SpeechRecognition =
			(window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
		if (!SpeechRecognition) {
			toast.error("浏览器不支持语音输入，请使用 Chrome 或 Edge");
			return;
		}
		if (recording) {
			recognition?.stop();
			recording = false;
			return;
		}
		recognition = new SpeechRecognition();
		recognition.lang = "zh-CN";
		recognition.interimResults = true;
		recognition.continuous = true;
		recognition.onresult = (e: any) => {
			let transcript = "";
			for (let i = e.resultIndex; i < e.results.length; i++) {
				transcript += e.results[i][0].transcript;
			}
			prompt = transcript;
			// 手动触发textarea高度调整
			const ta = document.getElementById("chat-textarea") as HTMLTextAreaElement;
			if (ta) {
				ta.style.height = "";
				ta.style.height = Math.min(ta.scrollHeight, 200) + "px";
			}
		};
		recognition.onerror = () => {
			recording = false;
		};
		recognition.onend = () => {
			recording = false;
		};
		recognition.start();
		recording = true;
	}

	// 文件/图片上传
	let fileInput: HTMLInputElement;

	function handleFileSelect(e: Event) {
		const target = e.target as HTMLInputElement;
		const files = target.files;
		if (!files) return;
		for (const file of files) {
			processFile(file);
		}
		target.value = "";
	}

	function processFile(file: File) {
		if (file.size > 10 * 1024 * 1024) {
			toast.error("文件过大（最大 10MB）");
			return;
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
				uploadingFiles = uploadingFiles.map((item) => (item === uploadedFile ? parsed : item));
			}
		};
		reader.readAsDataURL(file);
	}

	function removeFile(idx: number) {
		uploadingFiles = uploadingFiles.filter((_, i) => i !== idx);
	}

	function handlePaste(e: ClipboardEvent) {
		const items = e.clipboardData?.items;
		if (!items) return;
		for (const item of items) {
			if (item.type.startsWith("image/")) {
				const file = item.getAsFile();
				if (file) processFile(file);
			}
		}
	}

	function handleDrop(e: DragEvent) {
		e.preventDefault();
		const files = e.dataTransfer?.files;
		if (!files) return;
		for (const file of files) {
			processFile(file);
		}
	}

	function handleDragOver(e: DragEvent) {
		e.preventDefault();
	}

	async function doSubmit() {
		if (prompt.trim() === "" && uploadingFiles.length === 0) return;
		uploadingFiles = await ensureFilesParsed(uploadingFiles);
		await submitPrompt(prompt.trim());
	}

	onDestroy(() => {
		if (recognition) {
			recognition.abort();
			recognition = null;
			recording = false;
		}
	});

	// 移动端键盘适配
	let inputWrapper: HTMLDivElement;
	onMount(() => {
		if (window.visualViewport) {
			const handler = () => {
				const vv = window.visualViewport!;
				if (inputWrapper) {
					inputWrapper.style.paddingBottom = window.innerHeight - vv.height + "px";
				}
			};
			window.visualViewport.addEventListener("resize", handler);
			window.visualViewport.addEventListener("scroll", handler);
			return () => {
				window.visualViewport?.removeEventListener("resize", handler);
				window.visualViewport?.removeEventListener("scroll", handler);
			};
		}
	});
</script>

<svelte:window on:paste={handlePaste} />

<div class="relative w-full" bind:this={inputWrapper}>
	{#if autoScroll === false && messages.length > 0}
		<button
			class="absolute -top-12 left-1/2 z-20 flex h-9 w-9 -translate-x-1/2 items-center justify-center rounded-full border border-rose-100/80 bg-white/95 text-gray-500 shadow-lift backdrop-blur transition hover:border-rose-200 hover:text-rose-600 dark:border-gray-700 dark:bg-gray-900/95 dark:text-gray-300 dark:shadow-none dark:hover:text-rose-300"
			on:click={() => {
				autoScroll = true;
				onScrollToBottom();
			}}
			aria-label="滚动到最新消息"
			title="滚动到最新消息"
		>
			<svg
				xmlns="http://www.w3.org/2000/svg"
				viewBox="0 0 20 20"
				fill="currentColor"
				class="h-4 w-4"
			>
				<path
					fill-rule="evenodd"
					d="M10 3a.75.75 0 01.75.75v10.638l3.96-4.158a.75.75 0 111.08 1.04l-5.25 5.5a.75.75 0 01-1.08 0l-5.25-5.5a.75.75 0 111.08-1.04l3.96 4.158V3.75A.75.75 0 0110 3z"
					clip-rule="evenodd"
				/>
			</svg>
		</button>
	{/if}

	<div class="mx-auto w-full max-w-3xl px-3 pb-3 sm:px-4 sm:pb-4">
		<!-- 上传文件预览 -->
		{#if uploadingFiles.length > 0}
			<div class="mb-2 flex flex-wrap gap-2 px-1">
				{#each uploadingFiles as file, i}
					<div class="group relative">
						{#if file.type.startsWith("image/")}
							<img
								src={file.data}
								alt={file.name}
								class="h-16 w-16 rounded-2xl border border-gray-200/70 object-cover dark:border-gray-700"
							/>
						{:else}
							<div
								class="flex h-16 max-w-[140px] flex-col justify-center rounded-2xl border border-rose-100/80 bg-white/90 px-3 shadow-soft dark:border-gray-700 dark:bg-gray-900/90 dark:shadow-none"
							>
								<span class="truncate text-xs text-gray-600 dark:text-gray-300">{file.name}</span>
								{#if file.parseStatus === "pending"}
									<span class="mt-1 text-[10px] text-rose-500">解析中</span>
								{:else if file.parseStatus === "done" && file.text}
									<span class="mt-1 text-[10px] text-sage-600 dark:text-sage-300">已解析</span>
								{:else if file.parseStatus === "error"}
									<span class="mt-1 text-[10px] text-red-500">解析失败</span>
								{/if}
							</div>
						{/if}
						<button
							class="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-gray-700 text-xs text-white opacity-100 transition hover:bg-red-500 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
							on:click={() => removeFile(i)}
							aria-label="移除文件"
							title="移除文件"
						>
							×
						</button>
					</div>
				{/each}
			</div>
		{/if}

		<form
			class="relative flex w-full flex-col rounded-[1.75rem] border border-rose-100/80 bg-white/95 shadow-lift transition-all focus-within:border-rose-300 focus-within:ring-4 focus-within:ring-rose-100/60 dark:border-gray-700/80 dark:bg-gray-900/95 dark:text-gray-100 dark:shadow-none dark:focus-within:border-rose-500/50 dark:focus-within:ring-rose-500/10"
			on:submit|preventDefault={doSubmit}
			on:dragover={handleDragOver}
			on:drop={handleDrop}
		>
			<textarea
				id="chat-textarea"
				class="block max-h-[220px] min-h-[54px] w-full resize-none rounded-[1.75rem] bg-transparent px-4 pb-1 pt-3.5 text-[0.9375rem] leading-relaxed text-gray-900 outline-none placeholder-gray-400 focus:ring-0 dark:text-gray-100 dark:placeholder-gray-500"
				placeholder={agentMode ? "描述你遇到的问题，Agent 会调用工具帮你处理…" : "说点什么…"}
				bind:value={prompt}
				on:keydown={(e) => {
					if (e.isComposing || e.keyCode === 229) return;
					if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
						e.preventDefault();
						if (prompt.trim() !== "" || uploadingFiles.length > 0) {
							doSubmit();
						}
					} else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
						e.preventDefault();
						doSubmit();
					}
				}}
				rows="1"
				on:input={(e) => {
					e.target.style.height = "";
					e.target.style.height = Math.min(e.target.scrollHeight, 220) + "px";
				}}
			/>

			<div class="flex flex-wrap items-center gap-1 px-2.5 pb-2.5 pt-1">
				<input
					type="file"
					accept="image/*,.txt,.md,.csv,.pdf,.doc,.docx,.xls,.xlsx,.pptx"
					multiple
					class="hidden"
					bind:this={fileInput}
					on:change={handleFileSelect}
				/>
				<button
					type="button"
					class="flex h-9 w-9 items-center justify-center rounded-full text-gray-400 transition hover:bg-rose-50 hover:text-rose-600 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-rose-300"
					on:click={() => fileInput?.click()}
					title="上传文件"
					aria-label="上传文件"
				>
					<svg
						xmlns="http://www.w3.org/2000/svg"
						class="h-5 w-5"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
					>
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13"
						/>
					</svg>
				</button>

				<button
					type="button"
					class="flex h-9 w-9 items-center justify-center rounded-full transition {recording
						? 'bg-red-100 text-red-500 dark:bg-red-900/30'
						: 'text-gray-400 hover:bg-rose-50 hover:text-rose-600 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-rose-300'}"
					on:click={toggleVoice}
					title="语音输入"
					aria-label="语音输入"
				>
					<svg
						xmlns="http://www.w3.org/2000/svg"
						viewBox="0 0 20 20"
						fill="currentColor"
						class="h-5 w-5"
					>
						<path d="M7 4a3 3 0 016 0v4a3 3 0 01-6 0V4z" />
						<path
							fill-rule="evenodd"
							d="M5.5 9.643a.75.75 0 00-1.5 0c0 3.147 2.626 5.75 5.925 5.986a.375.375 0 01.15.728A6.252 6.252 0 004.75 10a.75.75 0 00-1.5 0 7.75 7.75 0 005.5 7.448V18.5h-2a.75.75 0 000 1.5h5a.75.75 0 000-1.5h-2v-1.052a7.749 7.749 0 005.5-7.448.75.75 0 00-1.5 0A6.25 6.25 0 017.5 15.75a.375.375 0 01-.15-.728c3.299-.236 5.925-2.84 5.925-5.986a.75.75 0 00-1.5 0C11.775 12.687 9.197 15 10 15A4.75 4.75 0 015.5 9.643z"
							clip-rule="evenodd"
						/>
					</svg>
				</button>

				{#if messages.length === 0}
					<span class="mx-1 hidden h-5 w-px bg-gray-200 dark:bg-gray-700 sm:inline-block" />
					<div
						class="flex flex-shrink-0 items-center rounded-full bg-gray-100/90 p-0.5 text-xs dark:bg-gray-800"
						title="切换聊天模式"
						role="group"
						aria-label="切换聊天模式"
					>
						<button
							type="button"
							class="h-7 rounded-full px-2.5 whitespace-nowrap transition {agentMode
								? 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
								: 'bg-white text-rose-700 shadow-sm ring-1 ring-rose-100 dark:bg-gray-700 dark:text-rose-200 dark:ring-0'}"
							aria-pressed={!agentMode}
							on:click={() => (agentMode = false)}
						>
							聊天
						</button>
						<button
							type="button"
							class="h-7 rounded-full px-2.5 whitespace-nowrap transition {agentMode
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
				{/if}

				<div class="ml-auto flex items-center gap-1 pl-1">
					{#if messages.length == 0 || messages.at(-1)?.done == true}
						<button
							class="{prompt !== '' || uploadingFiles.length > 0
								? 'bg-rose-500 text-white shadow-sm shadow-rose-900/20 hover:bg-rose-600 dark:hover:bg-rose-400'
								: 'bg-gray-100 text-gray-400 dark:bg-gray-800 dark:text-gray-600'} flex h-9 w-9 items-center justify-center rounded-full transition"
							type="submit"
							disabled={prompt.trim() === "" && uploadingFiles.length === 0}
							aria-label="发送消息"
							title="发送消息"
						>
							<svg
								xmlns="http://www.w3.org/2000/svg"
								viewBox="0 0 20 20"
								fill="currentColor"
								class="h-4 w-4"
							>
								<path
									fill-rule="evenodd"
									d="M10 3a.75.75 0 01.75.75v10.638l3.96-4.158a.75.75 0 111.08 1.04l-5.25 5.5a.75.75 0 01-1.08 0l-5.25-5.5a.75.75 0 111.08-1.04l3.96 4.158V3.75A.75.75 0 0110 3z"
									clip-rule="evenodd"
								/>
							</svg>
						</button>
					{:else}
						<button
							class="flex h-9 w-9 items-center justify-center rounded-full bg-rose-50 text-rose-600 ring-1 ring-rose-100 transition hover:bg-rose-100 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-0 dark:hover:bg-rose-500/25"
							type="button"
							on:click={stopResponse}
							aria-label="停止生成"
							title="停止生成"
						>
							<svg
								xmlns="http://www.w3.org/2000/svg"
								viewBox="0 0 24 24"
								fill="currentColor"
								class="h-5 w-5"
							>
								<path
									fill-rule="evenodd"
									d="M2.25 12c0-5.385 4.365-9.75 9.75-9.75s9.75 4.365 9.75 9.75-4.365 9.75-9.75 9.75S2.25 17.385 2.25 12zm6-2.438c0-.724.588-1.312 1.313-1.312h4.874c.725 0 1.313.588 1.313 1.313v4.874c0 .725-.588 1.313-1.313 1.313H9.564a1.312 1.312 0 01-1.313-1.313V9.564z"
									clip-rule="evenodd"
								/>
							</svg>
						</button>
					{/if}
				</div>
			</div>
		</form>
		<p class="mt-2 hidden text-center text-[11px] text-gray-400 dark:text-gray-500 sm:block">
			Enter 发送，Shift + Enter 换行
		</p>
	</div>
</div>
