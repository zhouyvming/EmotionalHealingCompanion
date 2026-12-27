<script lang="ts">
	import { v4 as uuidv4 } from "uuid";
	import { onMount, onDestroy } from "svelte";

	import { settings, db, chats, chatId, sidebarOpen } from "$lib/stores";
	import { createChatHandlers } from "$lib/chat/ollama";
	import type { UploadingFile } from "$lib/client/fileParser";

	import MessageInput from "$lib/components/chat/MessageInput.svelte";
	import Messages from "$lib/components/chat/Messages.svelte";
	import { page } from "$app/stores";
	import { browser } from "$app/environment";

	const stopRef = { value: false };
	const abortRef = { value: null as AbortController | null };
	let abortRefs: AbortController[] = [];
	let autoScroll = true;
	let scrollPane: HTMLDivElement | null = null;
	const BOTTOM_THRESHOLD = 72;

	function handleMessagesScroll() {
		if (!scrollPane) return;
		const distance = scrollPane.scrollHeight - scrollPane.scrollTop - scrollPane.clientHeight;
		autoScroll = distance <= BOTTOM_THRESHOLD;
	}

	function scrollMessagesToBottom(behavior: ScrollBehavior = "auto") {
		if (!scrollPane) return;
		scrollPane.scrollTo({ top: scrollPane.scrollHeight, behavior });
	}

	function handleJumpToBottom() {
		autoScroll = true;
		scrollMessagesToBottom("smooth");
	}

	let selectedModels = [""];
	let agentMode = browser && localStorage.getItem("chatMode") === "agent";
	let kbId = "";
	let title = "";
	let prompt = "";
	let uploadingFiles: UploadingFile[] = [];

	let messages: any[] = [];
	let history: any = {
		messages: {},
		currentId: null
	};
	let updateCounter = 0;

	$: if (browser) {
		localStorage.setItem("chatMode", agentMode ? "agent" : "chat");
	}

	$: updateCounter,
		(() => {
			if (history.currentId !== null && history.messages[history.currentId]) {
				let _messages: any[] = [];
				let currentMessage = history.messages[history.currentId];
				while (currentMessage !== null) {
					_messages.unshift({ ...currentMessage });
					currentMessage =
						currentMessage.parentId !== null ? history.messages[currentMessage.parentId] : null;
				}
				messages = _messages;
			} else {
				messages = [];
			}
		})();

	// 检查是否有流式消息
	$: isStreaming = messages.some((m) => m.role === "assistant" && !m.done && !m.error);

	function getCtx() {
		return {
			messages,
			history,
			title,
			selectedModels,
			stopRef,
			abortRef,
			abortRefs,
			autoScroll,
			uploadingFiles,
			kbId,
			getKbId: () => kbId,
			settings: $settings,
			db: $db,
			chats,
			chatId,
			get chatId() {
				return $chatId;
			},
			isNewChat: true,
			notifyUpdate: () => {
				updateCounter++;
			}
		};
	}

	const handlers = createChatHandlers(getCtx);
	const {
		submitPrompt,
		submitAgentPrompt,
		stopResponse,
		regenerateResponse,
		editMessage,
		deleteMessage
	} = handlers;

	const onTitleSet = (t: string) => {
		title = t;
	};

	const wrappedSubmit = async (userPrompt: string) => {
		prompt = "";
		if (agentMode) {
			await submitAgentPrompt(userPrompt, onTitleSet, true);
		} else {
			await submitPrompt(userPrompt, onTitleSet, true);
		}
		uploadingFiles = [];
		// 确保侧边栏拿到最新的聊天列表（含生成后的标题）
		if ($db && !$settings.privacyMode) {
			await chats.set(await $db.getChats());
		}
	};

	const wrappedRegenerate = () => regenerateResponse(onTitleSet);
	const wrappedEdit = async (messageId: string, newContent: string) => {
		await editMessage(messageId, newContent, onTitleSet);
	};
	const wrappedDelete = async (messageId: string) => {
		await deleteMessage(messageId);
	};

	let unsubChatId: () => void;
	let cleanupMediaQuery: () => void;

	onMount(async () => {
		await chatId.set(uuidv4());

		// 系统主题监听
		const mediaQuery = window.matchMedia("(prefers-color-scheme: light)");
		const handleThemeChange = () => {
			const currentTheme = localStorage.theme;
			if (currentTheme === "system") {
				document.documentElement.classList.remove("light", "dark");
				document.documentElement.classList.add(mediaQuery.matches ? "light" : "dark");
			}
		};
		mediaQuery.addEventListener("change", handleThemeChange);
		cleanupMediaQuery = () => mediaQuery.removeEventListener("change", handleThemeChange);

		unsubChatId = chatId.subscribe(async () => {
			await initNewChat();
		});
	});

	onDestroy(() => {
		if (unsubChatId) unsubChatId();
		if (cleanupMediaQuery) cleanupMediaQuery();
	});

	const initNewChat = async () => {
		autoScroll = true;
		title = "";
		messages = [];
		history = { messages: {}, currentId: null };
		uploadingFiles = [];

		let _settings = JSON.parse(localStorage.getItem("settings") ?? "{}");
		selectedModels = $page.url.searchParams.get("models")
			? $page.url.searchParams.get("models")?.split(",")
			: _settings.models ?? [""];
		settings.set({ ..._settings });
	};
</script>

<div
	class="ui-page flex h-dvh min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden {$sidebarOpen
		? 'ml-[260px]'
		: ''}"
>
	<div
		bind:this={scrollPane}
		on:scroll={handleMessagesScroll}
		class="min-h-0 flex-1 overflow-y-auto"
	>
		<Messages
			bind:selectedModels
			bind:history
			bind:messages
			bind:autoScroll
			bind:prompt
			bind:uploadingFiles
			bind:kbId
			bind:agentMode
			submitPrompt={wrappedSubmit}
			regenerateResponse={wrappedRegenerate}
			editMessage={wrappedEdit}
			deleteMessage={wrappedDelete}
			scrollToBottom={scrollMessagesToBottom}
			onAgentApproval={(approvalId, approved) =>
				handlers.resolveAgentApproval(approvalId, approved)}
			onBranchNavigate={async () => {
				if (!$settings.privacyMode && $db) {
					await $db.updateChatById($chatId, { messages, history });
				}
			}}
		/>
	</div>

	{#if messages.length > 0}
		<div class="ui-composer-fade relative z-10 flex-shrink-0 pt-2">
			<MessageInput
				bind:prompt
				bind:autoScroll
				{messages}
				bind:selectedModels
				bind:uploadingFiles
				bind:kbId
				bind:agentMode
				submitPrompt={wrappedSubmit}
				onScrollToBottom={handleJumpToBottom}
				{stopResponse}
			/>
		</div>
	{/if}
</div>
