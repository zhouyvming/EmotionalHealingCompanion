import type { ChatSettings, UploadedFile } from "$lib/types/chat";

export type AgentToolName =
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

export type AgentPermissionLevel = "allow" | "ask" | "deny";

export interface AgentPlanItem {
	content: string;
	status: "pending" | "in_progress" | "completed";
}

export interface AgentSource {
	title: string;
	url?: string;
	filename?: string;
}

export interface AgentTraceStep {
	id: string;
	type: "plan" | "tool" | "observation" | "final";
	status: "pending" | "running" | "done" | "error";
	title: string;
	summary?: string;
	toolName?: AgentToolName;
	sources?: AgentSource[];
	plan?: AgentPlanItem[];
	approval?: "pending" | "approved" | "denied";
	approvalDetail?: string;
	createdAt: string;
}

export interface AgentToolCallAction {
	action: "tool_call";
	tool: AgentToolName;
	arguments?: Record<string, unknown>;
	reason?: string;
}

export interface AgentFinalAnswerAction {
	action: "final_answer";
	answer: string;
}

export type AgentAction = AgentToolCallAction | AgentFinalAnswerAction;

export interface AgentToolObservation {
	toolName: AgentToolName;
	summary: string;
	content: string;
	sources: AgentSource[];
	error?: string;
	plan?: AgentPlanItem[];
}

export interface AgentApprovalRequest {
	id: string;
	toolName: AgentToolName;
	title: string;
	summary: string;
	detail?: string;
}

export interface AgentToolContext {
	model?: string;
	userPrompt: string;
	settings: ChatSettings;
	kbId?: string;
	uploadedFiles?: UploadedFile[];
	commandsEnabled?: boolean;
	signal?: AbortSignal;
}

export interface AgentRunContext extends AgentToolContext {
	model: string;
	messages: { role: string; content: string }[];
	onTraceUpdate: (steps: AgentTraceStep[]) => void;
	shouldStop: () => boolean;
	requestApproval?: (request: AgentApprovalRequest) => Promise<boolean>;
}
