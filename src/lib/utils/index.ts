import { v4 as uuidv4 } from "uuid";

const PRIVATE_HOSTNAMES = new Set(["localhost", "localhost.localdomain"]);

const parseIPv4 = (host: string): number[] | null => {
	const parts = host.split(".");
	if (parts.length !== 4) return null;
	const nums = parts.map((part) => (part === "" ? NaN : Number(part)));
	if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
	return nums;
};

const isPrivateIPv4 = (parts: number[]) => {
	const [a, b] = parts;
	if (a === 0 || a === 10 || a === 127) return true;
	if (a === 100 && b >= 64 && b <= 127) return true;
	if (a === 169 && b === 254) return true;
	if (a === 172 && b >= 16 && b <= 31) return true;
	if (a === 192 && b === 168) return true;
	return false;
};

const isPrivateIPv6 = (hostname: string) => {
	const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
	if (host === "::1" || host === "::") return true;
	if (/^fe[89ab][0-9a-f]:/.test(host) || /^f[cd][0-9a-f]{2}:/.test(host)) return true;
	const mapped = host.match(/^::ffff:(.+)$/);
	if (!mapped) return false;
	const rest = mapped[1];
	if (rest.includes(".")) {
		const parts = parseIPv4(rest);
		return parts ? isPrivateIPv4(parts) : true;
	}
	const hex = rest.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
	if (!hex) return false;
	const high = parseInt(hex[1], 16);
	const low = parseInt(hex[2], 16);
	return isPrivateIPv4([high >> 8, high & 255, low >> 8, low & 255]);
};

export const isPrivateUrl = (urlString: string): boolean => {
	try {
		const u = new URL(urlString);
		let host = u.hostname.toLowerCase();
		if (host.startsWith("[") || host.includes(":")) return isPrivateIPv6(host);
		host = host.replace(/\.+$/, "");
		if (!host) return true;
		if (PRIVATE_HOSTNAMES.has(host) || host.endsWith(".localhost")) return true;
		const ipv4 = parseIPv4(host);
		if (ipv4) return isPrivateIPv4(ipv4);
		// 单标签主机名（如 intranet、redis）通常只能在内网解析
		if (!host.includes(".")) return true;
		return false;
	} catch {
		return true;
	}
};

export const sanitizeRedirectPath = (path: string | null): string | null => {
	if (!path) return null;
	// 仅允许站内相对路径，阻止协议相对、反斜杠和控制字符绕过
	if (!path.startsWith("/") || path.startsWith("//")) return null;
	if (path.includes("\\") || /[\u0000-\u001f\u007f]/.test(path)) return null;
	return path;
};

const padDatePart = (value: number) => String(value).padStart(2, "0");

export const localDateString = (date = new Date()) =>
	`${date.getFullYear()}-${padDatePart(date.getMonth() + 1)}-${padDatePart(date.getDate())}`;

export const datetimeNow = (date = new Date()) =>
	`${localDateString(date)}T${padDatePart(date.getHours())}:${padDatePart(
		date.getMinutes()
	)}:${padDatePart(date.getSeconds())}`;

export const splitStream = (splitOn: string) => {
	let buffer = "";
	return new TransformStream({
		transform(chunk, controller) {
			buffer += chunk;
			// 统一处理 \r\n 和 \n 行尾
			buffer = buffer.replace(/\r\n/g, "\n");
			const parts = buffer.split(splitOn);
			parts.slice(0, -1).forEach((part) => controller.enqueue(part));
			buffer = parts[parts.length - 1];
		},
		flush(controller) {
			if (buffer) controller.enqueue(buffer);
		}
	});
};

export const convertMessagesToHistory = (messages: any[]) => {
	let history: any = {
		messages: {},
		currentId: null
	};

	let parentMessageId: string | null = null;
	let messageId: string | null = null;

	for (const message of messages) {
		messageId = uuidv4();

		if (parentMessageId !== null) {
			history.messages[parentMessageId].childrenIds = [
				...history.messages[parentMessageId].childrenIds,
				messageId
			];
		}

		history.messages[messageId] = {
			...message,
			id: messageId,
			parentId: parentMessageId,
			childrenIds: []
		};

		parentMessageId = messageId;
	}

	history.currentId = messageId;
	return history;
};

export const removeMessageBranch = (
	history: { messages: Record<string, any>; currentId: string | null },
	messageId: string
) => {
	const removeChildren = (id: string) => {
		for (const childId of history.messages[id]?.childrenIds ?? []) {
			removeChildren(childId);
			delete history.messages[childId];
		}
	};
	removeChildren(messageId);

	const message = history.messages[messageId];
	if (!message) return;

	if (message.parentId && history.messages[message.parentId]) {
		history.messages[message.parentId].childrenIds = history.messages[
			message.parentId
		].childrenIds.filter((cid: string) => cid !== messageId);
	}

	const currentIdWasDeleted =
		history.currentId === messageId || !history.messages[history.currentId!];
	delete history.messages[messageId];

	if (currentIdWasDeleted) {
		history.currentId = message.parentId;
	}
};

export const safeJsonParse = <T = any>(val: string | object | null | undefined, fallback?: T): T => {
	if (val == null) return fallback as T;
	if (typeof val === "object") return val as unknown as T;
	try {
		return JSON.parse(val) as T;
	} catch {
		return fallback as T;
	}
};
