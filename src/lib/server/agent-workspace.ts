import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";

export class AgentWorkspaceError extends Error {
	status: number;
	constructor(message: string, status = 400) {
		super(message);
		this.name = "AgentWorkspaceError";
		this.status = status;
	}
}

export const COMMAND_ALLOWLIST = ["node", "git", "python", "python3", "py", "rg"] as const;

const MAX_LIST_ENTRIES = 200;
const MAX_READ_BYTES = 512 * 1024;
const MAX_READ_LINES = 400;
const MAX_WRITE_CHARS = 100 * 1024;
const MAX_SEARCH_MATCHES = 50;
const MAX_SEARCH_FILES = 600;
const MAX_SEARCH_FILE_BYTES = 256 * 1024;
const MAX_SEARCH_QUERY_CHARS = 100;
const COMMAND_TIMEOUT_MS = 15000;
const COMMAND_MAX_BUFFER = 256 * 1024;
const COMMAND_MAX_OUTPUT_CHARS = 12000;
const SKIP_DIRECTORIES = new Set(["node_modules", ".git", ".svelte-kit", "build"]);

export function isCommandToolEnabled() {
	const value = (process.env.AGENT_ENABLE_COMMAND_TOOL ?? "").trim().toLowerCase();
	return value === "1" || value === "true" || value === "yes";
}

export async function getWorkspaceCapabilities() {
	return {
		commandsEnabled: isCommandToolEnabled(),
		workspaceEnabled: true,
		allowedCommands: [...COMMAND_ALLOWLIST]
	};
}

export async function getWorkspaceRoot(username: string) {
	const baseDir = process.env.AGENT_WORKSPACE_DIR?.trim()
		? path.resolve(process.env.AGENT_WORKSPACE_DIR.trim())
		: path.resolve(process.cwd(), ".agent-workspace");
	const userDir = createHash("sha256")
		.update(`agent-workspace:${username}`)
		.digest("hex")
		.slice(0, 16);
	const target = path.join(baseDir, userDir);
	await fs.mkdir(target, { recursive: true });
	return fs.realpath(target);
}

function normalizeRelativePath(input: unknown): string {
	if (input === undefined || input === null) return "";
	if (typeof input !== "string") throw new AgentWorkspaceError("路径参数必须是字符串");
	const raw = input.replace(/\\/g, "/").trim();
	if (!raw || raw === ".") return "";
	if (raw.includes("\0")) throw new AgentWorkspaceError("路径包含非法字符");
	if (raw.startsWith("/") || path.isAbsolute(raw) || /^[a-zA-Z]:/.test(raw)) {
		throw new AgentWorkspaceError("仅支持工作区内的相对路径");
	}
	const segments = raw.split("/").filter((segment) => segment !== "" && segment !== ".");
	if (segments.some((segment) => segment === "..")) {
		throw new AgentWorkspaceError("路径不能超出工作区");
	}
	return segments.join("/");
}

async function resolveSafePath(root: string, relativeInput?: unknown) {
	const relative = normalizeRelativePath(relativeInput);
	const target = relative ? path.resolve(root, relative) : root;
	if (target !== root && !target.startsWith(root + path.sep)) {
		throw new AgentWorkspaceError("路径不能超出工作区");
	}
	await assertRealPathInsideRoot(root, target);
	return { relative, target };
}

async function assertRealPathInsideRoot(root: string, target: string) {
	let current = target;
	while (true) {
		try {
			const real = await fs.realpath(current);
			if (real !== root && !real.startsWith(root + path.sep)) {
				throw new AgentWorkspaceError("路径不能超出工作区（符号链接受限）");
			}
			return;
		} catch (error: any) {
			if (error instanceof AgentWorkspaceError) throw error;
			if (error?.code === "ENOENT") {
				const parent = path.dirname(current);
				if (parent === current) throw new AgentWorkspaceError("路径无效");
				current = parent;
				continue;
			}
			if (error?.code === "ENOTDIR") throw new AgentWorkspaceError("路径中的父级不是目录");
			throw error;
		}
	}
}

async function assertNotSymlink(target: string) {
	try {
		const stat = await fs.lstat(target);
		if (stat.isSymbolicLink()) throw new AgentWorkspaceError("不允许操作符号链接");
		return stat;
	} catch (error: any) {
		if (error instanceof AgentWorkspaceError) throw error;
		if (error?.code === "ENOENT") return null;
		throw error;
	}
}

function toPosixRelative(root: string, target: string) {
	return path.relative(root, target).split(path.sep).join("/");
}

function isTextContent(text: string) {
	return !text.includes("\0");
}

function parsePositiveInteger(value: unknown, fallback: number, max: number) {
	const number = typeof value === "number" ? value : Number(value);
	if (!Number.isFinite(number)) return fallback;
	return Math.min(Math.max(Math.trunc(number), 1), max);
}

async function actionListFiles(root: string, body: Record<string, unknown>) {
	const { relative, target } = await resolveSafePath(root, body.path);
	const recursive = body.recursive === true;
	let stat;
	try {
		stat = await fs.stat(target);
	} catch {
		throw new AgentWorkspaceError("目录不存在", 404);
	}
	if (!stat.isDirectory()) throw new AgentWorkspaceError("目标不是目录");

	const entries: { path: string; type: "file" | "directory"; size?: number }[] = [];
	let truncated = false;

	const visit = async (dir: string, depth: number) => {
		if (entries.length >= MAX_LIST_ENTRIES) {
			truncated = true;
			return;
		}
		const items = await fs.readdir(dir, { withFileTypes: true });
		items.sort((a, b) => {
			if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
			return a.name.localeCompare(b.name);
		});
		for (const item of items) {
			if (entries.length >= MAX_LIST_ENTRIES) {
				truncated = true;
				return;
			}
			if (item.isSymbolicLink()) continue;
			const fullPath = path.join(dir, item.name);
			const relPath = toPosixRelative(root, fullPath);
			if (item.isDirectory()) {
				if (SKIP_DIRECTORIES.has(item.name)) continue;
				entries.push({ path: relPath, type: "directory" });
				if (recursive && depth < 6) await visit(fullPath, depth + 1);
			} else if (item.isFile()) {
				let size: number | undefined;
				try {
					size = (await fs.stat(fullPath)).size;
				} catch {
					size = undefined;
				}
				entries.push({ path: relPath, type: "file", size });
			}
		}
	};

	await visit(target, 0);
	return { path: relative, entries, truncated };
}

async function actionReadFile(root: string, body: Record<string, unknown>) {
	const { relative, target } = await resolveSafePath(root, body.path);
	if (!relative) throw new AgentWorkspaceError("需要提供文件路径");
	const linkStat = await assertNotSymlink(target);
	if (!linkStat) throw new AgentWorkspaceError("文件不存在", 404);
	if (linkStat.isDirectory()) throw new AgentWorkspaceError("目标是目录，无法作为文件读取");
	if (linkStat.size > MAX_READ_BYTES) {
		throw new AgentWorkspaceError(`文件过大（上限 ${Math.round(MAX_READ_BYTES / 1024)}KB）`);
	}
	const text = await fs.readFile(target, "utf8");
	if (!isTextContent(text)) throw new AgentWorkspaceError("二进制文件无法读取");
	const allLines = text.split(/\r?\n/);
	const totalLines = allLines.length;
	const startLine = parsePositiveInteger(body.start_line, 1, totalLines);
	const requestedEnd =
		body.end_line === undefined
			? startLine + MAX_READ_LINES - 1
			: parsePositiveInteger(body.end_line, startLine, totalLines);
	const endLine = Math.max(startLine, Math.min(requestedEnd, startLine + MAX_READ_LINES - 1, totalLines));
	return {
		path: relative,
		content: allLines.slice(startLine - 1, endLine).join("\n"),
		totalLines,
		startLine,
		endLine,
		truncated: startLine > 1 || endLine < totalLines
	};
}

async function actionSearchFiles(root: string, body: Record<string, unknown>) {
	const query = typeof body.query === "string" ? body.query.trim() : "";
	if (!query) throw new AgentWorkspaceError("需要提供搜索关键词 query");
	if (query.length > MAX_SEARCH_QUERY_CHARS) {
		throw new AgentWorkspaceError(`搜索关键词过长（上限 ${MAX_SEARCH_QUERY_CHARS} 字符）`);
	}
	const { relative, target } = await resolveSafePath(root, body.path);
	let stat;
	try {
		stat = await fs.stat(target);
	} catch {
		throw new AgentWorkspaceError("搜索目录不存在", 404);
	}
	if (!stat.isDirectory()) throw new AgentWorkspaceError("搜索路径必须是目录");

	const needle = query.toLowerCase();
	const matches: { path: string; line?: number; text: string }[] = [];
	let scannedFiles = 0;
	let truncated = false;

	const visit = async (dir: string, depth: number) => {
		if (truncated || depth > 8) return;
		let items;
		try {
			items = await fs.readdir(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const item of items) {
			if (truncated) return;
			if (item.isSymbolicLink()) continue;
			const fullPath = path.join(dir, item.name);
			const relPath = toPosixRelative(root, fullPath);
			if (item.isDirectory()) {
				if (SKIP_DIRECTORIES.has(item.name)) continue;
				await visit(fullPath, depth + 1);
				continue;
			}
			if (!item.isFile()) continue;
			scannedFiles++;
			if (scannedFiles > MAX_SEARCH_FILES) {
				truncated = true;
				return;
			}
			if (item.name.toLowerCase().includes(needle)) {
				matches.push({ path: relPath, text: "(文件名匹配)" });
				if (matches.length >= MAX_SEARCH_MATCHES) {
					truncated = true;
					return;
				}
			}
			let fileStat;
			try {
				fileStat = await fs.stat(fullPath);
			} catch {
				continue;
			}
			if (!fileStat.isFile() || fileStat.size > MAX_SEARCH_FILE_BYTES) continue;
			let text: string;
			try {
				text = await fs.readFile(fullPath, "utf8");
			} catch {
				continue;
			}
			if (!isTextContent(text)) continue;
			const lines = text.split(/\r?\n/);
			for (let index = 0; index < lines.length; index++) {
				const lineText = lines[index];
				if (!lineText.toLowerCase().includes(needle)) continue;
				matches.push({
					path: relPath,
					line: index + 1,
					text: lineText.trim().slice(0, 200)
				});
				if (matches.length >= MAX_SEARCH_MATCHES) {
					truncated = true;
					return;
				}
			}
		}
	};

	await visit(target, 0);
	return { query, path: relative, matches, scannedFiles, truncated };
}

async function actionWriteFile(root: string, body: Record<string, unknown>) {
	const { relative, target } = await resolveSafePath(root, body.path);
	if (!relative) throw new AgentWorkspaceError("需要提供文件路径");
	const content = typeof body.content === "string" ? body.content : null;
	if (content === null) throw new AgentWorkspaceError("需要提供文本内容 content");
	if (content.length > MAX_WRITE_CHARS) {
		throw new AgentWorkspaceError(`写入内容过长（上限 ${Math.round(MAX_WRITE_CHARS / 1024)}KB）`);
	}
	const existing = await assertNotSymlink(target);
	if (existing?.isDirectory()) throw new AgentWorkspaceError("目标是目录，无法写入文件");
	const parent = path.dirname(target);
	await fs.mkdir(parent, { recursive: true });
	await assertRealPathInsideRoot(root, parent);
	await fs.writeFile(target, content, "utf8");
	return { path: relative, bytes: Buffer.byteLength(content, "utf8") };
}

async function actionEditFile(root: string, body: Record<string, unknown>) {
	const { relative, target } = await resolveSafePath(root, body.path);
	if (!relative) throw new AgentWorkspaceError("需要提供文件路径");
	const oldText = typeof body.old_text === "string" ? body.old_text : "";
	const newText = typeof body.new_text === "string" ? body.new_text : "";
	if (!oldText) throw new AgentWorkspaceError("old_text 不能为空");
	if (oldText.length > MAX_WRITE_CHARS || newText.length > MAX_WRITE_CHARS) {
		throw new AgentWorkspaceError("替换文本过长");
	}
	const linkStat = await assertNotSymlink(target);
	if (!linkStat) throw new AgentWorkspaceError("文件不存在", 404);
	if (linkStat.isDirectory()) throw new AgentWorkspaceError("目标是目录，无法编辑");
	if (linkStat.size > MAX_READ_BYTES) throw new AgentWorkspaceError("文件过大，无法编辑");
	const text = await fs.readFile(target, "utf8");
	if (!isTextContent(text)) throw new AgentWorkspaceError("二进制文件无法编辑");
	const index = text.indexOf(oldText);
	if (index === -1) throw new AgentWorkspaceError("未找到要替换的原始文本 old_text");
	const updated = text.slice(0, index) + newText + text.slice(index + oldText.length);
	if (updated.length > MAX_READ_BYTES) throw new AgentWorkspaceError("编辑后的文件过大");
	await fs.writeFile(target, updated, "utf8");
	return { path: relative, replacements: 1, bytes: Buffer.byteLength(updated, "utf8") };
}

function buildSafeEnv() {
	const env: NodeJS.ProcessEnv = {};
	const blocked = /(SECRET|PASSWORD|TOKEN|API_KEY|MYSQL|JWT|ENCRYPT)/i;
	for (const [key, value] of Object.entries(process.env)) {
		if (value === undefined) continue;
		if (key === "NODE_OPTIONS" || blocked.test(key)) continue;
		env[key] = value;
	}
	return env;
}

function runExecutable(executable: string, args: string[], cwd: string) {
	return new Promise<{ stdout: string; stderr: string; exitCode: number; timedOut: boolean }>(
		(resolve, reject) => {
			execFile(
				executable,
				args,
				{
					cwd,
					timeout: COMMAND_TIMEOUT_MS,
					maxBuffer: COMMAND_MAX_BUFFER,
					windowsHide: true,
					shell: false,
					env: buildSafeEnv()
				},
				(error: any, stdout, stderr) => {
					if (error && typeof error.code === "string") {
						if (error.code === "ENOENT") {
							reject(new AgentWorkspaceError(`命令不存在或不在 PATH 中：${executable}`));
							return;
						}
						if (error.code === "EACCES" || error.code === "EPERM") {
							reject(new AgentWorkspaceError(`没有权限执行命令：${executable}`));
							return;
						}
					}
					const timedOut = Boolean(error?.killed) || error?.signal === "SIGTERM";
					let exitCode = 0;
					if (error) {
						exitCode = typeof error.code === "number" ? error.code : timedOut ? -1 : 1;
					}
					resolve({
						stdout: String(stdout ?? "").slice(0, COMMAND_MAX_OUTPUT_CHARS),
						stderr: String(stderr ?? "").slice(0, COMMAND_MAX_OUTPUT_CHARS),
						exitCode,
						timedOut
					});
				}
			);
		}
	);
}

async function actionRunCommand(root: string, body: Record<string, unknown>) {
	if (!isCommandToolEnabled()) {
		throw new AgentWorkspaceError(
			"服务端未开启命令执行工具（需设置环境变量 AGENT_ENABLE_COMMAND_TOOL=true）",
			403
		);
	}
	const command = typeof body.command === "string" ? body.command.trim() : "";
	if (!command || !/^[a-zA-Z0-9_-]+$/.test(command)) {
		throw new AgentWorkspaceError("command 必须是单个可执行文件名，不能包含路径或参数");
	}
	if (!(COMMAND_ALLOWLIST as readonly string[]).includes(command)) {
		throw new AgentWorkspaceError(`命令不在白名单中：${command}`);
	}
	const rawArgs = Array.isArray(body.args) ? body.args : [];
	if (rawArgs.length > 50) throw new AgentWorkspaceError("参数数量过多");
	const args: string[] = [];
	for (const item of rawArgs) {
		if (typeof item !== "string" && typeof item !== "number") {
			throw new AgentWorkspaceError("args 只能包含字符串参数");
		}
		const value = String(item);
		if (value.length > 500) throw new AgentWorkspaceError("单个参数过长");
		args.push(value);
	}
	const result = await runExecutable(command, args, root);
	return { command, args, ...result };
}

export async function executeWorkspaceAction(
	username: string,
	action: string,
	body: Record<string, unknown>
) {
	const root = await getWorkspaceRoot(username);
	switch (action) {
		case "list_files":
			return actionListFiles(root, body);
		case "read_file":
			return actionReadFile(root, body);
		case "search_files":
			return actionSearchFiles(root, body);
		case "write_file":
			return actionWriteFile(root, body);
		case "edit_file":
			return actionEditFile(root, body);
		case "run_command":
			return actionRunCommand(root, body);
		default:
			throw new AgentWorkspaceError(`未知的工作区操作：${action}`, 400);
	}
}
