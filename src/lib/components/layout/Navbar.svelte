<script lang="ts">
	import { v4 as uuidv4 } from "uuid";

	import { goto } from "$app/navigation";
	import { chatId, db } from "$lib/stores";

	export let title: string = "情感疗愈伴侣";
	export let showActions = false;
	export let agentMode = false;

	let editTitle = "";
	let showDeleteConfirm = false;
	let showRenameInput = false;

	$: if ($chatId) {
		showRenameInput = false;
		showDeleteConfirm = false;
		editTitle = "";
	}

	function startRename() {
		editTitle = title;
		showRenameInput = true;
	}

	function confirmRename() {
		if (editTitle.trim() && editTitle !== title) {
			$db.updateChatById($chatId, { title: editTitle.trim() });
			title = editTitle.trim();
		}
		showRenameInput = false;
	}

	function cancelRename() {
		showRenameInput = false;
		editTitle = "";
	}

	async function confirmDelete() {
		showDeleteConfirm = false;
		await $db.deleteChatById($chatId);
	}
</script>

<header
	class="relative z-20 flex h-14 flex-shrink-0 items-center border-b border-rose-100/60 bg-white/70 text-gray-800 backdrop-blur-xl dark:border-gray-800/80 dark:bg-gray-950/60 dark:text-gray-200"
>
	<div class="mx-auto flex w-full max-w-3xl items-center gap-1 px-3 sm:px-4">
		<button
			class="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl text-gray-500 transition hover:bg-rose-50 hover:text-rose-600 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-rose-300"
			aria-label="新建对话"
			title="新建对话"
			on:click={async () => {
				goto("/");
				await chatId.set(uuidv4());
			}}
		>
			<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" class="h-5 w-5">
				<path
					d="M5.433 13.917l1.262-3.155A4 4 0 017.58 9.42l6.92-6.918a2.121 2.121 0 013 3l-6.92 6.918c-.383.383-.84.685-1.343.886l-3.154 1.262a.5.5 0 01-.65-.65z"
				/>
				<path
					d="M3.5 5.75c0-.69.56-1.25 1.25-1.25H10A.75.75 0 0010 3H4.75A2.75 2.75 0 002 5.75v9.5A2.75 2.75 0 004.75 18h9.5A2.75 2.75 0 0017 15.25V10a.75.75 0 00-1.5 0v5.25c0 .69-.56 1.25-1.25 1.25h-9.5c-.69 0-1.25-.56-1.25-1.25v-9.5z"
				/>
			</svg>
		</button>

		<div class="flex min-w-0 flex-1 items-center gap-2 px-1">
			{#if showRenameInput}
				<input
					bind:value={editTitle}
					class="min-w-0 flex-1 rounded-lg bg-white/80 px-2 py-1 text-sm text-gray-900 outline-none ring-1 ring-rose-200 transition focus:ring-2 focus:ring-rose-300 dark:bg-gray-900/80 dark:text-gray-100 dark:ring-gray-700"
					aria-label="对话标题"
					on:keydown={(e) => {
						if (e.isComposing || e.keyCode === 229) return;
						if (e.key === "Enter") confirmRename();
						if (e.key === "Escape") cancelRename();
					}}
				/>
				<button
					class="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg text-sage-600 transition hover:bg-sage-50 dark:text-sage-300 dark:hover:bg-gray-800"
					on:click={confirmRename}
					aria-label="保存标题"
				>
					<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" class="h-4 w-4">
						<path
							fill-rule="evenodd"
							d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z"
							clip-rule="evenodd"
						/>
					</svg>
				</button>
				<button
					class="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg text-gray-400 transition hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-900/30"
					on:click={cancelRename}
					aria-label="取消重命名"
				>
					<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" class="h-4 w-4">
						<path
							d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z"
						/>
					</svg>
				</button>
			{:else}
				<span
					class="truncate text-sm font-medium text-gray-900 dark:text-gray-100"
					title={title || "情感疗愈伴侣"}
				>
					{title !== "" ? title : "情感疗愈伴侣"}
				</span>
				{#if agentMode}
					<span
						class="inline-flex flex-shrink-0 items-center rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-600 ring-1 ring-rose-100/80 dark:bg-rose-500/10 dark:text-rose-300 dark:ring-0"
					>
						Agent
					</span>
				{/if}
			{/if}
		</div>

		{#if showActions}
			<div class="flex flex-shrink-0 items-center gap-0.5">
				{#if showDeleteConfirm}
					<span class="mr-1 hidden text-xs text-gray-500 sm:inline">确认删除?</span>
					<button
						class="flex h-9 w-9 items-center justify-center rounded-xl text-red-500 transition hover:bg-red-50 dark:hover:bg-red-900/30"
						on:click={confirmDelete}
						aria-label="确认删除"
					>
						<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" class="h-4 w-4">
							<path
								fill-rule="evenodd"
								d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z"
								clip-rule="evenodd"
							/>
						</svg>
					</button>
					<button
						class="flex h-9 w-9 items-center justify-center rounded-xl text-gray-400 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-gray-800"
						on:click={() => {
							showDeleteConfirm = false;
						}}
						aria-label="取消删除"
					>
						<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" class="h-4 w-4">
							<path
								d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z"
							/>
						</svg>
					</button>
				{:else}
					<button
						class="flex h-9 w-9 items-center justify-center rounded-xl text-gray-500 transition hover:bg-rose-50 hover:text-rose-600 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-rose-300"
						on:click={startRename}
						title="重命名"
						aria-label="重命名"
					>
						<svg
							xmlns="http://www.w3.org/2000/svg"
							fill="none"
							viewBox="0 0 24 24"
							stroke-width="1.5"
							stroke="currentColor"
							class="h-4 w-4"
						>
							<path
								stroke-linecap="round"
								stroke-linejoin="round"
								d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L6.832 19.82a4.5 4.5 0 01-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 011.13-1.897L16.863 4.487zm0 0L19.5 7.125"
							/>
						</svg>
					</button>
					<button
						class="flex h-9 w-9 items-center justify-center rounded-xl text-gray-500 transition hover:bg-red-50 hover:text-red-500 dark:text-gray-400 dark:hover:bg-red-900/30"
						on:click={() => {
							showDeleteConfirm = true;
						}}
						title="删除"
						aria-label="删除"
					>
						<svg
							xmlns="http://www.w3.org/2000/svg"
							fill="none"
							viewBox="0 0 24 24"
							stroke-width="1.5"
							stroke="currentColor"
							class="h-4 w-4"
						>
							<path
								stroke-linecap="round"
								stroke-linejoin="round"
								d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0"
							/>
						</svg>
					</button>
				{/if}
			</div>
		{/if}
	</div>
</header>
