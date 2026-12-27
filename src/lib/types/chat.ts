import type {
	DeepSeekCitation,
	DeepSeekReasoningEffort,
	DeepSeekToolView,
	DeepSeekUsageSummary
} from "$lib/chat/deepseek";

import type { AgentPermissionLevel } from "$lib/agent/types";

export interface UploadedFile {
	name: string;
	type: string;
	data: string;
	text?: string;
	parseStatus?: "pending" | "done" | "error";
	parseError?: string;
}

export interface AgentTraceStep {
	id: string;
	type: "plan" | "tool" | "observation" | "final";
	status: "pending" | "running" | "done" | "error";
	title: string;
	summary?: string;
	toolName?:
		| "current_time"
		| "weather_lookup"
		| "web_search"
		| "fetch_url"
		| "query_knowledge_base"
		| "uploaded_file_context"
		| "update_plan"
		| "list_files"
		| "read_file"
		| "search_files"
		| "write_file"
		| "edit_file"
		| "run_command";
	sources?: { title: string; url?: string; filename?: string }[];
	plan?: { content: string; status: "pending" | "in_progress" | "completed" }[];
	approval?: "pending" | "approved" | "denied";
	approvalDetail?: string;
	createdAt: string;
}

export interface ChatMessage {
	id: string;
	parentId: string | null;
	childrenIds: string[];
	role: "user" | "assistant" | "system";
	content: string;
	images?: string[];
	files?: UploadedFile[];
	model?: string;
	timestamp?: string;
	done?: boolean;
	error?: boolean;
	context?: unknown;
	info?: Record<string, unknown>;
	agentTrace?: AgentTraceStep[];
	reasoning?: string;
	citations?: DeepSeekCitation[];
	serverToolCalls?: unknown[];
	deepseekTools?: DeepSeekToolView[];
	deepseekUsage?: DeepSeekUsageSummary;
}

export interface ChatHistory {
	messages: Record<string, ChatMessage>;
	currentId: string | null;
}

export interface ChatSettings {
	systemPrompt?: string;
	emotionSensing?: boolean;
	num_ctx?: number;
	temperature?: number;
	top_p?: number;
	max_tokens?: number;
	seed?: number;
	stop?: string;
	privacyMode?: boolean;
	titleAutoGenerate?: boolean;
	localModelProvider?: "ollama" | "openai-compatible";
	localOpenAIBaseUrl?: string;
	localOpenAIApiKey?: string;
	localOpenAIName?: string;
	deepseekThinking?: boolean;
	deepseekReasoningEffort?: DeepSeekReasoningEffort;
	deepseekWebSearch?: boolean;
	deepseekReadUrl?: boolean;
	agentWorkspaceEnabled?: boolean;
	agentToolPermissions?: Record<string, AgentPermissionLevel>;
	[key: string]: unknown;
}
