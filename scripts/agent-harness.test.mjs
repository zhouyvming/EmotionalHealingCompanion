import assert from "node:assert/strict";
import test from "node:test";

const {
	AGENT_TOOL_META,
	getAgentPermission,
	resolveAgentPermissions,
	isAgentToolAvailable,
	getAvailableAgentTools,
	describeAgentToolApproval
} = await import("../src/lib/agent/harness.ts");

const {
	parseAgentAction,
	buildAgentDecisionPrompt
} = await import("../src/lib/agent/core.ts");

test("default permissions keep info tools allowed, writes ask and commands denied", () => {
	const permissions = resolveAgentPermissions(null);
	assert.equal(permissions.read_file, "allow");
	assert.equal(permissions.list_files, "allow");
	assert.equal(permissions.update_plan, "allow");
	assert.equal(permissions.write_file, "ask");
	assert.equal(permissions.edit_file, "ask");
	assert.equal(permissions.run_command, "deny");
});

test("configured permissions override defaults and ignore invalid values", () => {
	const settings = {
		agentToolPermissions: { write_file: "allow", read_file: "ask", run_command: "bogus" }
	};
	assert.equal(getAgentPermission("write_file", settings), "allow");
	assert.equal(getAgentPermission("read_file", settings), "ask");
	assert.equal(getAgentPermission("run_command", settings), "deny");
	assert.equal(getAgentPermission("unknown_tool", settings), "deny");
});

test("workspace and command tools respect availability switches", () => {
	const settings = { agentWorkspaceEnabled: true };
	assert.equal(
		isAgentToolAvailable("read_file", settings, {
			hasKnowledgeBase: false,
			hasUploadedFiles: false
		}),
		true
	);
	assert.equal(
		isAgentToolAvailable("read_file", { agentWorkspaceEnabled: false }, {
			hasKnowledgeBase: false,
			hasUploadedFiles: false
		}),
		false
	);
	assert.equal(
		isAgentToolAvailable("run_command", settings, {
			hasKnowledgeBase: false,
			hasUploadedFiles: false,
			commandsEnabled: false
		}),
		false
	);
	assert.equal(
		isAgentToolAvailable("run_command", settings, {
			hasKnowledgeBase: false,
			hasUploadedFiles: false,
			commandsEnabled: true
		}),
		true
	);
	assert.equal(
		isAgentToolAvailable("query_knowledge_base", settings, {
			hasKnowledgeBase: false,
			hasUploadedFiles: false
		}),
		false
	);
});

test("getAvailableAgentTools excludes denied and unavailable tools", () => {
	const tools = getAvailableAgentTools(
		{ agentToolPermissions: { web_search: "deny", write_file: "ask" } },
		{ hasKnowledgeBase: false, hasUploadedFiles: false, commandsEnabled: false }
	);
	const names = tools.map((tool) => tool.meta.name);
	assert.equal(names.includes("web_search"), false);
	assert.equal(names.includes("write_file"), true);
	assert.equal(names.includes("run_command"), false);
	assert.equal(tools.find((tool) => tool.meta.name === "write_file").permission, "ask");
	assert.equal(new Set(AGENT_TOOL_META.map((meta) => meta.name)).size, AGENT_TOOL_META.length);
});

test("describeAgentToolApproval shows file path, edit preview and command", () => {
	const writeDetail = describeAgentToolApproval({
		action: "tool_call",
		tool: "write_file",
		arguments: { path: "notes/todo.md", content: "hello workspace" }
	});
	assert.ok(writeDetail.includes("notes/todo.md"));
	assert.ok(writeDetail.includes("hello workspace"));

	const editDetail = describeAgentToolApproval({
		action: "tool_call",
		tool: "edit_file",
		arguments: { path: "a.txt", old_text: "old", new_text: "new" }
	});
	assert.ok(editDetail.includes("原文本"));
	assert.ok(editDetail.includes("替换为"));

	const commandDetail = describeAgentToolApproval({
		action: "tool_call",
		tool: "run_command",
		arguments: { command: "node", args: ["--version"] }
	});
	assert.equal(commandDetail, "执行命令：node --version");
});

test("agent action parser accepts harness tools", () => {
	assert.deepEqual(
		parseAgentAction('{"action":"tool_call","tool":"update_plan","arguments":{"items":[]}}'),
		{ action: "tool_call", tool: "update_plan", arguments: { items: [] }, reason: undefined }
	);
	assert.deepEqual(
		parseAgentAction(
			'{"action":"tool_call","tool":"run_command","arguments":{"command":"node","args":["--version"]}}'
		),
		{
			action: "tool_call",
			tool: "run_command",
			arguments: { command: "node", args: ["--version"] },
			reason: undefined
		}
	);
});

test("decision prompt lists allowed tools, marks approval and includes plan", () => {
	const prompt = buildAgentDecisionPrompt({
		userPrompt: "整理工作区文件",
		observations: [],
		hasKnowledgeBase: false,
		hasUploadedFiles: false,
		allowedTools: ["update_plan", "list_files", "write_file"],
		askTools: ["write_file"],
		plan: [
			{ content: "查看目录", status: "in_progress" },
			{ content: "写入总结", status: "pending" }
		]
	});
	assert.ok(prompt.includes("- list_files:"));
	assert.ok(prompt.includes("- write_file:"));
	assert.ok(prompt.includes("(requires user approval before execution)"));
	assert.equal(prompt.includes("- web_search:"), false);
	assert.ok(prompt.includes("[in_progress] 查看目录"));
	assert.ok(prompt.includes("[pending] 写入总结"));
});
