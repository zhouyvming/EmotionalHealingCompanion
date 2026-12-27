import type { AgentPermissionLevel, AgentToolCallAction, AgentToolName } from "./types";

export type AgentToolGroup = "info" | "workspace" | "system";

export interface AgentToolMeta {
	name: AgentToolName;
	label: string;
	description: string;
	group: AgentToolGroup;
	risk: "read" | "write" | "execute";
	defaultPermission: AgentPermissionLevel;
	requiresWorkspace?: boolean;
	requiresCommandEnv?: boolean;
}

export interface AgentHarnessSettings {
	agentWorkspaceEnabled?: boolean;
	agentToolPermissions?: Record<string, AgentPermissionLevel>;
}

export interface AgentToolAvailability {
	hasKnowledgeBase: boolean;
	hasUploadedFiles: boolean;
	commandsEnabled?: boolean;
}

export const AGENT_TOOL_META: AgentToolMeta[] = [
	{
		name: "current_time",
		label: "当前时间",
		description: "获取当前日期、时间和时区。",
		group: "info",
		risk: "read",
		defaultPermission: "allow"
	},
	{
		name: "weather_lookup",
		label: "天气查询",
		description: "查询城市实时天气与今日预报。",
		group: "info",
		risk: "read",
		defaultPermission: "allow"
	},
	{
		name: "web_search",
		label: "联网搜索",
		description: "实时公开网页搜索，返回近期优先的结果和来源链接。",
		group: "info",
		risk: "read",
		defaultPermission: "allow"
	},
	{
		name: "fetch_url",
		label: "读取网页",
		description: "抓取公网 http/https 链接的可读文本。",
		group: "info",
		risk: "read",
		defaultPermission: "allow"
	},
	{
		name: "query_knowledge_base",
		label: "查询知识库",
		description: "检索当前选择的知识库片段。",
		group: "info",
		risk: "read",
		defaultPermission: "allow"
	},
	{
		name: "uploaded_file_context",
		label: "读取上传文件",
		description: "读取本条消息附带文件的已解析文本。",
		group: "info",
		risk: "read",
		defaultPermission: "allow"
	},
	{
		name: "update_plan",
		label: "更新任务计划",
		description: "创建或更新任务待办清单，标记待处理、进行中和已完成。",
		group: "system",
		risk: "read",
		defaultPermission: "allow"
	},
	{
		name: "list_files",
		label: "列出工作区文件",
		description: "列出 Agent 沙箱工作区目录下的文件与文件夹。",
		group: "workspace",
		risk: "read",
		defaultPermission: "allow",
		requiresWorkspace: true
	},
	{
		name: "read_file",
		label: "读取工作区文件",
		description: "按行读取 Agent 沙箱工作区内的文本文件。",
		group: "workspace",
		risk: "read",
		defaultPermission: "allow",
		requiresWorkspace: true
	},
	{
		name: "search_files",
		label: "搜索工作区",
		description: "在工作区文件名和文本内容中搜索关键词。",
		group: "workspace",
		risk: "read",
		defaultPermission: "allow",
		requiresWorkspace: true
	},
	{
		name: "write_file",
		label: "写入工作区文件",
		description: "在工作区创建或覆盖写入文本文件。",
		group: "workspace",
		risk: "write",
		defaultPermission: "ask",
		requiresWorkspace: true
	},
	{
		name: "edit_file",
		label: "编辑工作区文件",
		description: "对工作区文本文件执行精确文本替换。",
		group: "workspace",
		risk: "write",
		defaultPermission: "ask",
		requiresWorkspace: true
	},
	{
		name: "run_command",
		label: "执行命令",
		description: "在沙箱工作区目录内执行白名单命令（无 shell，不支持管道和重定向）。",
		group: "workspace",
		risk: "execute",
		defaultPermission: "deny",
		requiresWorkspace: true,
		requiresCommandEnv: true
	}
];

const META_BY_NAME = new Map<string, AgentToolMeta>(AGENT_TOOL_META.map((meta) => [meta.name, meta]));

export function getAgentToolMeta(name: string): AgentToolMeta | undefined {
	return META_BY_NAME.get(name);
}

export function isAgentPermissionLevel(value: unknown): value is AgentPermissionLevel {
	return value === "allow" || value === "ask" || value === "deny";
}

export function getDefaultAgentPermissions(): Record<AgentToolName, AgentPermissionLevel> {
	const permissions = {} as Record<AgentToolName, AgentPermissionLevel>;
	for (const meta of AGENT_TOOL_META) {
		permissions[meta.name] = meta.defaultPermission;
	}
	return permissions;
}

export function resolveAgentPermissions(
	configured?: Record<string, unknown> | null
): Record<AgentToolName, AgentPermissionLevel> {
	const resolved = getDefaultAgentPermissions();
	if (!configured) return resolved;
	for (const meta of AGENT_TOOL_META) {
		const value = configured[meta.name];
		if (isAgentPermissionLevel(value)) resolved[meta.name] = value;
	}
	return resolved;
}

export function getAgentPermission(
	name: string,
	settings?: AgentHarnessSettings | null
): AgentPermissionLevel {
	const meta = META_BY_NAME.get(name);
	const configured = settings?.agentToolPermissions?.[name];
	if (isAgentPermissionLevel(configured)) return configured;
	return meta?.defaultPermission ?? "deny";
}

export function isAgentWorkspaceEnabled(settings?: AgentHarnessSettings | null): boolean {
	return settings?.agentWorkspaceEnabled !== false;
}

export function isAgentToolAvailable(
	name: string,
	settings: AgentHarnessSettings | null | undefined,
	availability: AgentToolAvailability
): boolean {
	const meta = META_BY_NAME.get(name);
	if (!meta) return false;
	if (meta.name === "query_knowledge_base") return availability.hasKnowledgeBase;
	if (meta.name === "uploaded_file_context") return availability.hasUploadedFiles;
	if (meta.requiresWorkspace && !isAgentWorkspaceEnabled(settings)) return false;
	if (meta.requiresCommandEnv && availability.commandsEnabled !== true) return false;
	return true;
}

export function getAvailableAgentTools(
	settings: AgentHarnessSettings | null | undefined,
	availability: AgentToolAvailability
): { meta: AgentToolMeta; permission: AgentPermissionLevel }[] {
	const tools: { meta: AgentToolMeta; permission: AgentPermissionLevel }[] = [];
	for (const meta of AGENT_TOOL_META) {
		if (!isAgentToolAvailable(meta.name, settings, availability)) continue;
		const permission = getAgentPermission(meta.name, settings);
		if (permission === "deny") continue;
		tools.push({ meta, permission });
	}
	return tools;
}

function previewText(value: string, limit = 280) {
	const cleaned = value.replace(/\r\n/g, "\n");
	return cleaned.length > limit ? `${cleaned.slice(0, limit)}…` : cleaned;
}

export function describeAgentToolApproval(action: AgentToolCallAction): string {
	const args = action.arguments ?? {};
	const path = typeof args.path === "string" ? args.path : "(未提供路径)";
	if (action.tool === "write_file") {
		const content = typeof args.content === "string" ? args.content : "";
		return `写入文件：${path}\n内容预览（${content.length} 字符）：\n${previewText(content)}`;
	}
	if (action.tool === "edit_file") {
		const oldText = typeof args.old_text === "string" ? args.old_text : "";
		const newText = typeof args.new_text === "string" ? args.new_text : "";
		return `编辑文件：${path}\n原文本：\n${previewText(oldText, 200)}\n替换为：\n${previewText(
			newText,
			200
		)}`;
	}
	if (action.tool === "run_command") {
		const command = typeof args.command === "string" ? args.command : "(未提供命令)";
		const commandArgs = Array.isArray(args.args)
			? args.args.filter((item): item is string => typeof item === "string")
			: [];
		return `执行命令：${[command, ...commandArgs].join(" ")}`;
	}
	try {
		return previewText(JSON.stringify(args), 500);
	} catch {
		return "";
	}
}
