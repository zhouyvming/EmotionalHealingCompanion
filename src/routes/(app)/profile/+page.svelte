<script lang="ts">
	import { onMount } from "svelte";
	import { goto } from "$app/navigation";
	import { user, sidebarOpen, db } from "$lib/stores";
	import { authFetch } from "$lib/client/http";
	import toast from "svelte-french-toast";

	let avatarInput: HTMLInputElement;
	let currentUser: { username: string; token: string } | null = null;

	let editingProfile = false;
	let editUsername = "";
	let editEmail = "";
	let profileSubmitting = false;
	let showLogoutConfirm = false;

	let showPasswordForm = false;
	let oldPassword = "";
	let newPassword = "";
	let confirmPassword = "";
	let passwordSubmitting = false;

	onMount(() => {
		const stored = JSON.parse(localStorage.getItem("user") ?? "null");
		if (!stored || !stored.token) {
			goto("/login");
			return;
		}
		currentUser = stored;
	});

	const startEditProfile = () => {
		editUsername = $user?.username ?? "";
		editEmail = $user?.email ?? "";
		editingProfile = true;
	};

	const cancelEditProfile = () => {
		editingProfile = false;
	};

	const handleSaveProfile = async () => {
		if (!editUsername.trim()) {
			toast.error("用户名不能为空");
			return;
		}
		const stored = JSON.parse(localStorage.getItem("user") ?? "{}");
		profileSubmitting = true;
		try {
			const res = await authFetch("/api/user/profile", {
				method: "PUT",
				body: JSON.stringify({
					newUsername: editUsername.trim() !== stored.username ? editUsername.trim() : undefined,
					newEmail: editEmail.trim()
				})
			});
			if (!res.ok) {
				const err = await res.json();
				throw new Error(err.error || "保存失败");
			}
			const data = await res.json();
			// 更新 localStorage 和 store
			const updatedUser = { ...stored, ...data.user };
			if (data.token) updatedUser.token = data.token;
			localStorage.setItem("user", JSON.stringify(updatedUser));
			user.set(updatedUser);
			toast.success("个人信息已更新");
			editingProfile = false;
		} catch (error: any) {
			toast.error(error.message || "保存失败");
		} finally {
			profileSubmitting = false;
		}
	};

	const handleChangePassword = async () => {
		if (!oldPassword.trim()) {
			toast.error("请输入当前密码");
			return;
		}
		if (!newPassword.trim()) {
			toast.error("请输入新密码");
			return;
		}
		if (newPassword.trim() !== confirmPassword.trim()) {
			toast.error("两次输入的新密码不一致");
			return;
		}
		const stored = JSON.parse(localStorage.getItem("user") ?? "{}");
		passwordSubmitting = true;
		try {
			const res = await authFetch("/api/user/profile", {
				method: "PUT",
				body: JSON.stringify({
					oldPassword: oldPassword.trim(),
					newPassword: newPassword.trim()
				})
			});
			if (!res.ok) {
				const err = await res.json();
				throw new Error(err.error || "修改失败");
			}
			toast.success("密码修改成功");
			showPasswordForm = false;
			oldPassword = "";
			newPassword = "";
			confirmPassword = "";
		} catch (error: any) {
			toast.error(error.message || "修改失败");
		} finally {
			passwordSubmitting = false;
		}
	};

	const handleAvatarUpload = (e: Event) => {
		const target = e.target as HTMLInputElement;
		const file = target.files?.[0];
		if (!file) return;

		const reader = new FileReader();
		reader.onload = (ev) => {
			const img = new Image();
			img.onload = async () => {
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

				try {
					const res = await authFetch("/api/user/profile", {
						method: "PUT",
						body: JSON.stringify({ avatar: base64 })
					});
					if (!res.ok) throw new Error();
					const data = await res.json();
					const stored = JSON.parse(localStorage.getItem("user") ?? "{}");
					const updatedUser = { ...stored, ...data.user };
					if (data.token) updatedUser.token = data.token;
					localStorage.setItem("user", JSON.stringify(updatedUser));
					user.set(updatedUser);
					toast.success("头像已更新");
				} catch {
					toast.error("头像更新失败");
				}
			};
			img.src = ev.target?.result as string;
		};
		reader.readAsDataURL(file);
		target.value = "";
	};

	const handleRemoveAvatar = async () => {
		try {
			const res = await authFetch("/api/user/profile", {
				method: "PUT",
				body: JSON.stringify({ avatar: null })
			});
			if (!res.ok) throw new Error();
			const stored = JSON.parse(localStorage.getItem("user") ?? "{}");
			delete stored.avatar;
			localStorage.setItem("user", JSON.stringify(stored));
			user.set(stored);
			toast.success("头像已移除");
		} catch {
			toast.error("头像移除失败");
		}
	};

	const handleLogout = () => {
		localStorage.removeItem("user");
		goto("/login");
	};

	const handleExportJSON = async () => {
		if (!$db) {
			toast.error("暂无数据");
			return;
		}
		const data = await $db.exportChats();
		const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = "chats-backup.json";
		a.click();
		URL.revokeObjectURL(url);
		toast.success("JSON 已导出");
	};

	const handleExportMarkdown = async () => {
		if (!$db) {
			toast.error("暂无数据");
			return;
		}
		const data = await $db.exportChats();
		let md = "# 情感疗愈伴侣 - 对话记录\n\n";
		for (const chat of data) {
			md += `## ${chat.title || "未命名对话"}\n`;
			const messages = Array.isArray(chat.messages) ? chat.messages : [];
			for (const msg of messages) {
				const role = msg.role === "user" ? "用户" : msg.model || "AI";
				md += `**${role}** (${chat.timestamp || ""})\n\n${msg.content || ""}\n\n---\n\n`;
			}
		}
		const blob = new Blob([md], { type: "text/markdown" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = "chats-export.md";
		a.click();
		URL.revokeObjectURL(url);
		toast.success("Markdown 已导出");
	};
</script>

<div class="ui-page flex w-full min-w-0 flex-1 justify-center {$sidebarOpen ? 'ml-[260px]' : ''}">
	<div class="mx-auto w-full max-w-2xl space-y-6 px-4 py-8">
		<!-- 个人信息卡片 -->
		<div class="ui-card p-6">
			<div class="flex items-center gap-5">
				<div class="relative flex-shrink-0">
					<div
						class="flex h-20 w-20 items-center justify-center overflow-hidden rounded-3xl bg-rose-100 ring-4 ring-white shadow-soft dark:bg-gray-800 dark:ring-gray-800/60 dark:shadow-none"
					>
						{#if $user?.avatar}
							<img src={$user.avatar} alt="avatar" class="w-full h-full object-cover" />
						{:else}
							<svg
								xmlns="http://www.w3.org/2000/svg"
								viewBox="0 0 20 20"
								fill="currentColor"
								class="w-10 h-10 text-rose-500 dark:text-rose-300"
							>
								<path
									d="M10 8a3 3 0 100-6 3 3 0 000 6zM3.465 14.493a1.23 1.23 0 00.41 1.412A9.957 9.957 0 0010 18c2.31 0 4.438-.784 6.131-2.1.43-.333.604-.903.408-1.41a7.002 7.002 0 00-13.074.003z"
								/>
							</svg>
						{/if}
					</div>
				</div>
				<div class="flex-1 min-w-0">
					{#if editingProfile}
						<div class="space-y-2">
							<div>
								<label
									class="mb-1 block text-xs font-medium text-gray-500 dark:text-gray-400"
									for="profile-username">用户名</label
								>
								<input
									id="profile-username"
									type="text"
									class="ui-field py-1.5"
									bind:value={editUsername}
								/>
							</div>
							<div>
								<label
									class="mb-1 block text-xs font-medium text-gray-500 dark:text-gray-400"
									for="profile-email">邮箱</label
								>
								<input
									id="profile-email"
									type="email"
									class="ui-field py-1.5"
									bind:value={editEmail}
								/>
							</div>
							<div class="flex gap-2 pt-1">
								<button
									class="ui-btn-primary min-h-[34px] px-3.5 text-xs"
									on:click={handleSaveProfile}
									disabled={profileSubmitting}
								>
									保存
								</button>
								<button
									class="ui-btn-secondary min-h-[34px] px-3.5 text-xs"
									on:click={cancelEditProfile}
								>
									取消
								</button>
							</div>
						</div>
					{:else}
						<div class="text-xl font-semibold text-gray-900 dark:text-gray-100">{$user?.username ?? "用户"}</div>
						{#if $user?.email}
							<div class="text-sm text-gray-500 dark:text-gray-400 mt-0.5">{$user.email}</div>
						{/if}
						<button
							class="mt-2 inline-flex min-h-[32px] items-center text-xs font-medium text-rose-600 transition hover:text-rose-700 dark:text-rose-400"
							on:click={startEditProfile}
						>
							编辑资料
						</button>
					{/if}
				</div>
			</div>
			<div class="flex gap-3 mt-5">
				<button class="ui-btn-primary" on:click={() => avatarInput?.click()}> 上传头像 </button>
				<input
					type="file"
					accept="image/*"
					class="hidden"
					bind:this={avatarInput}
					on:change={handleAvatarUpload}
				/>
				{#if $user?.avatar}
					<button class="ui-btn-secondary" on:click={handleRemoveAvatar}> 移除头像 </button>
				{/if}
			</div>
		</div>

		<!-- 修改密码卡片 -->
		<div class="ui-card p-6">
			{#if showPasswordForm}
				<h3 class="mb-4 text-base font-semibold text-gray-900 dark:text-gray-100">修改密码</h3>
				<div class="space-y-3">
					<div>
						<label
							class="mb-1.5 block text-sm font-medium text-gray-600 dark:text-gray-300"
							for="profile-old-password">当前密码</label
						>
						<input
							id="profile-old-password"
							type="password"
							class="ui-field"
							placeholder="请输入当前密码"
							bind:value={oldPassword}
						/>
					</div>
					<div>
						<label
							class="mb-1.5 block text-sm font-medium text-gray-600 dark:text-gray-300"
							for="profile-new-password">新密码</label
						>
						<input
							id="profile-new-password"
							type="password"
							class="ui-field"
							placeholder="请输入新密码"
							bind:value={newPassword}
						/>
					</div>
					<div>
						<label
							class="mb-1.5 block text-sm font-medium text-gray-600 dark:text-gray-300"
							for="profile-confirm-password">确认新密码</label
						>
						<input
							id="profile-confirm-password"
							type="password"
							class="ui-field"
							placeholder="请再次输入新密码"
							bind:value={confirmPassword}
						/>
					</div>
					<div class="flex gap-3 pt-2">
						<button
							class="ui-btn-primary"
							on:click={handleChangePassword}
							disabled={passwordSubmitting}
						>
							确认修改
						</button>
						<button
							class="ui-btn-secondary"
							on:click={() => {
								showPasswordForm = false;
							}}
						>
							取消
						</button>
					</div>
				</div>
			{:else}
				<div class="flex items-center justify-between gap-4">
					<div>
						<h3 class="text-base font-semibold text-gray-900 dark:text-gray-100">修改密码</h3>
						<p class="mt-0.5 text-sm text-gray-500 dark:text-gray-400">
							定期更换密码，保护你的账号安全
						</p>
					</div>
					<button
						class="ui-btn-secondary flex-shrink-0"
						on:click={() => {
							showPasswordForm = true;
						}}
					>
						修改密码
					</button>
				</div>
			{/if}
		</div>

		<!-- 帮助与反馈 -->
		<div class="ui-card p-6">
			<h3 class="mb-1 text-base font-semibold text-gray-900 dark:text-gray-100">帮助与反馈</h3>
			<p class="mb-4 text-sm text-gray-500 dark:text-gray-400">你的想法会帮助这里变得更好</p>
			<div class="grid grid-cols-2 gap-3">
				<button class="ui-btn-secondary w-full" on:click={() => goto("/advice_table")}>
					提交建议
				</button>
				<button class="ui-btn-secondary w-full" on:click={() => goto("/advice_table")}>
					提交反馈
				</button>
			</div>
		</div>

		<!-- 导出所有会话 -->
		<div class="ui-card p-6">
			<h3 class="mb-1 text-base font-semibold text-gray-900 dark:text-gray-100">导出所有会话</h3>
			<p class="mb-4 text-sm text-gray-500 dark:text-gray-400">将全部对话记录导出到本地文件</p>
			<div class="flex gap-3">
				<button class="ui-btn-secondary flex-1" on:click={handleExportJSON}> JSON </button>
				<button class="ui-btn-secondary flex-1" on:click={handleExportMarkdown}>
					Markdown
				</button>
			</div>
		</div>

		<!-- 账户操作卡片 -->
		<div class="ui-card p-6">
			{#if showLogoutConfirm}
				<div class="flex items-center justify-center gap-3">
					<span class="text-sm text-gray-500 dark:text-gray-400">确认退出登录?</span>
					<button
						class="rounded-xl bg-red-500 px-4 py-2 text-sm font-medium text-white transition hover:bg-red-600"
						on:click={handleLogout}
					>
						确认
					</button>
					<button
						class="ui-btn-secondary"
						on:click={() => {
							showLogoutConfirm = false;
						}}
					>
						取消
					</button>
				</div>
			{:else}
				<button
					class="w-full rounded-xl border border-red-200 bg-red-50 py-3 text-sm font-medium text-red-600 transition hover:bg-red-100 dark:border-red-800 dark:bg-red-900/30 dark:text-red-400 dark:hover:bg-red-900/50"
					on:click={() => {
						showLogoutConfirm = true;
					}}
				>
					退出登录
				</button>
			{/if}
		</div>
	</div>
</div>
