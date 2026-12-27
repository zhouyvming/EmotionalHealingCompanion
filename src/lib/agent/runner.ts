import {
	AGENT_MAX_STEPS,
	buildAgentDecisionPrompt,
	buildAgentFinalPrompt,
	createTraceStep,
	isWeatherQuery,
	parseAgentAction
} from "$lib/agent/core";
import {
	describeAgentToolApproval,
	getAgentPermission,
	getAvailableAgentTools,
	isAgentToolAvailable,
	type AgentHarnessSettings,
	type AgentToolAvailability
} from "$lib/agent/harness";
import { callAgentModel } from "$lib/agent/model";
import { executeAgentTool } from "$lib/agent/tools";
import {
	DEFAULT_SYSTEM_PROMPT,
	EMOTION_GUIDANCE,
	MARKDOWN_INSTRUCTION
} from "$lib/chat/prompts";
import { isCurrentTimeQuery, isRealtimeInfoQuery } from "$lib/chat/time";
import type {
	AgentPlanItem,
	AgentRunContext,
	AgentToolCallAction,
	AgentToolName,
	AgentToolObservation,
	AgentTraceStep
} from "$lib/agent/types";
import type { ChatSettings } from "$lib/types/chat";

function stoppedError() {
	return new DOMException("Agent stopped", "AbortError");
}

function isAbortLike(error: unknown) {
	return Boolean(error) && (error as { name?: string }).name === "AbortError";
}

function isStopped(context: AgentRunContext, error?: unknown) {
	return Boolean(context.shouldStop() || context.signal?.aborted || isAbortLike(error));
}

function buildAgentPersonaPrompt(settings: ChatSettings) {
	let prompt = settings.systemPrompt?.trim() || DEFAULT_SYSTEM_PROMPT;
	if (settings.emotionSensing !== false) {
		prompt = `${prompt}\n\n${EMOTION_GUIDANCE}`;
	}
	return prompt;
}

function updateStep(steps: AgentTraceStep[], id: string, patch: Partial<AgentTraceStep>) {
	return steps.map((step) => (step.id === id ? { ...step, ...patch } : step));
}

function appendStep(
	steps: AgentTraceStep[],
	step: Omit<AgentTraceStep, "id" | "createdAt">,
	onTraceUpdate: (steps: AgentTraceStep[]) => void
) {
	const next = [...steps, createTraceStep(step)];
	onTraceUpdate(next);
	return next;
}

function makeErrorObservation(toolName: AgentToolName, message: string): AgentToolObservation {
	return { toolName, summary: message, content: "", sources: [], error: message };
}

function hasParsedUploadedFiles(context: AgentRunContext) {
	return Boolean(
		context.uploadedFiles?.some((file) => !file.type.startsWith("image/") && file.text)
	);
}

function getToolAvailability(context: AgentRunContext): AgentToolAvailability {
	return {
		hasKnowledgeBase: Boolean(context.kbId),
		hasUploadedFiles: hasParsedUploadedFiles(context),
		commandsEnabled: context.commandsEnabled === true
	};
}

async function decideAction(
	context: AgentRunContext,
	observations: AgentToolObservation[],
	plan: AgentPlanItem[],
	parseError?: string
) {
	const settings = context.settings as AgentHarnessSettings;
	const available = getAvailableAgentTools(settings, getToolAvailability(context));
	const allowedTools = available.map((item) => item.meta.name);
	const askTools = available
		.filter((item) => item.permission === "ask")
		.map((item) => item.meta.name);
	const prompt = buildAgentDecisionPrompt({
		userPrompt: context.userPrompt,
		observations,
		hasKnowledgeBase: Boolean(context.kbId),
		hasUploadedFiles: hasParsedUploadedFiles(context),
		parseError,
		allowedTools,
		askTools,
		plan
	});
	const raw = await callAgentModel({
		model: context.model,
		settings: context.settings,
		json: true,
		signal: context.signal,
		messages: [
			{
				role: "system",
				content: `${buildAgentPersonaPrompt(
					context.settings
				)}\n\nYou are a tool-using agent inside an emotional support chat app. Regardless of the persona above, you must return one valid JSON object and no extra text.`
			},
			...context.messages,
			{ role: "user", content: prompt }
		]
	});
	return parseAgentAction(raw);
}

function actionTitle(action: AgentToolCallAction) {
	if (action.tool === "current_time") return "获取当前时间";
	if (action.tool === "weather_lookup") return "查询天气";
	if (action.tool === "web_search") return "联网搜索";
	if (action.tool === "fetch_url") return "读取网页";
	if (action.tool === "query_knowledge_base") return "查询知识库";
	if (action.tool === "uploaded_file_context") return "读取上传文件";
	if (action.tool === "update_plan") return "更新任务计划";
	if (action.tool === "list_files") return "列出工作区文件";
	if (action.tool === "read_file") return "读取工作区文件";
	if (action.tool === "search_files") return "搜索工作区";
	if (action.tool === "write_file") return "写入工作区文件";
	if (action.tool === "edit_file") return "编辑工作区文件";
	if (action.tool === "run_command") return "执行命令";
	return "调用工具";
}

async function runToolStep(
	context: AgentRunContext,
	steps: AgentTraceStep[],
	observations: AgentToolObservation[],
	action: AgentToolCallAction,
	reason: string
) {
	if (isStopped(context)) throw stoppedError();

	const title = actionTitle(action);
	const toolStep = createTraceStep({
		type: "tool",
		status: "running",
		title,
		toolName: action.tool,
		summary: reason
	});
	steps = [...steps, toolStep];
	context.onTraceUpdate(steps);

	const settings = context.settings as AgentHarnessSettings;
	const permission = getAgentPermission(action.tool, settings);
	const available = isAgentToolAvailable(action.tool, settings, getToolAvailability(context));

	if (!available) {
		const observation = makeErrorObservation(action.tool, "该工具当前不可用");
		observations.push(observation);
		steps = updateStep(steps, toolStep.id, {
			status: "error",
			approval: "denied",
			summary: observation.summary
		});
		context.onTraceUpdate(steps);
		return { steps, observation };
	}

	if (permission === "deny") {
		const observation = makeErrorObservation(action.tool, "该工具已在设置中被禁用");
		observations.push(observation);
		steps = updateStep(steps, toolStep.id, {
			status: "error",
			approval: "denied",
			summary: "该工具已在设置中被禁用"
		});
		context.onTraceUpdate(steps);
		return { steps, observation };
	}

	if (permission === "ask") {
		if (!context.requestApproval) {
			const observation = makeErrorObservation(action.tool, "当前环境无法请求用户审批，已跳过该工具调用");
			observations.push(observation);
			steps = updateStep(steps, toolStep.id, {
				status: "error",
				approval: "denied",
				summary: observation.summary
			});
			context.onTraceUpdate(steps);
			return { steps, observation };
		}
		const detail = describeAgentToolApproval(action);
		steps = updateStep(steps, toolStep.id, {
			status: "pending",
			approval: "pending",
			approvalDetail: detail,
			summary: reason || "等待用户确认"
		});
		context.onTraceUpdate(steps);

		let approved = false;
		try {
			approved = await context.requestApproval({
				id: toolStep.id,
				toolName: action.tool,
				title,
				summary: reason,
				detail
			});
		} catch {
			approved = false;
		}
		if (isStopped(context)) {
			steps = updateStep(steps, toolStep.id, {
				status: "error",
				summary: "已停止执行"
			});
			context.onTraceUpdate(steps);
			throw stoppedError();
		}
		if (!approved) {
			const observation: AgentToolObservation = {
				toolName: action.tool,
				summary: "用户拒绝了此工具调用",
				content: "用户拒绝了此工具调用，未执行。请尊重用户决定，不要重复请求同一操作。",
				sources: []
			};
			observations.push(observation);
			steps = updateStep(steps, toolStep.id, {
				status: "done",
				approval: "denied",
				summary: "已拒绝执行，未运行该工具"
			});
			context.onTraceUpdate(steps);
			return { steps, observation };
		}
		steps = updateStep(steps, toolStep.id, {
			status: "running",
			approval: "approved",
			summary: reason
		});
		context.onTraceUpdate(steps);
	}

	let observation: AgentToolObservation;
	try {
		observation = await executeAgentTool(action, context);
	} catch (error) {
		if (isStopped(context, error)) {
			steps = updateStep(steps, toolStep.id, { status: "error", summary: "已停止执行" });
			context.onTraceUpdate(steps);
			throw stoppedError();
		}
		throw error;
	}
	observations.push(observation);
	steps = updateStep(steps, toolStep.id, {
		status: observation.error ? "error" : "done",
		summary: observation.summary,
		sources: observation.sources,
		...(observation.plan ? { plan: observation.plan } : {})
	});
	context.onTraceUpdate(steps);
	return { steps, observation };
}

export async function runAgent(context: AgentRunContext) {
	let steps: AgentTraceStep[] = [];
	const observations: AgentToolObservation[] = [];
	let plan: AgentPlanItem[] = [];

	const applyResult = (result: { steps: AgentTraceStep[]; observation: AgentToolObservation }) => {
		steps = result.steps;
		if (result.observation.plan) plan = result.observation.plan;
	};

	steps = appendStep(
		steps,
		{
			type: "plan",
			status: "done",
			title: "制定信息整理计划",
			summary: "Agent 将按需调用搜索、网页、知识库、工作区或上传文件工具，并基于来源汇总回答。"
		},
		context.onTraceUpdate
	);

	if (context.kbId) {
		applyResult(
			await runToolStep(
				context,
				steps,
				observations,
				{
					action: "tool_call",
					tool: "query_knowledge_base",
					arguments: { query: context.userPrompt }
				},
				"当前会话已选择知识库，Agent 先从知识库检索相关信息。"
			)
		);
	}

	if (isWeatherQuery(context.userPrompt)) {
		const result = await runToolStep(
			context,
			steps,
			observations,
			{
				action: "tool_call",
				tool: "weather_lookup",
				arguments: { location: context.userPrompt, date: "today" }
			},
			"用户问题涉及天气，Agent 先执行专用天气查询。"
		);
		applyResult(result);
		if (result.observation.error) {
			applyResult(
				await runToolStep(
					context,
					steps,
					observations,
					{
						action: "tool_call",
						tool: "web_search",
						arguments: { query: context.userPrompt, freshness: "day" }
					},
					"专用天气查询失败，改用实时联网搜索补充核验。"
				)
			);
		}
	} else if (isCurrentTimeQuery(context.userPrompt)) {
		const result = await runToolStep(
			context,
			steps,
			observations,
			{ action: "tool_call", tool: "current_time", arguments: {} },
			"用户问题涉及当前时间，Agent 先执行实时联网时间查询。"
		);
		applyResult(result);
		if (result.observation.error) {
			applyResult(
				await runToolStep(
					context,
					steps,
					observations,
					{
						action: "tool_call",
						tool: "web_search",
						arguments: { query: context.userPrompt, freshness: "day" }
					},
					"实时联网时间查询失败，改用实时联网搜索补充核验。"
				)
			);
		}
	} else if (isRealtimeInfoQuery(context.userPrompt)) {
		applyResult(
			await runToolStep(
				context,
				steps,
				observations,
				{
					action: "tool_call",
					tool: "web_search",
					arguments: { query: context.userPrompt, freshness: "day" }
				},
				"用户问题涉及实时或最新信息，Agent 先执行实时联网搜索。"
			)
		);
	}

	for (let i = 0; i < AGENT_MAX_STEPS; i++) {
		if (isStopped(context)) throw stoppedError();

		let action;
		try {
			action = await decideAction(context, observations, plan);
		} catch (error: any) {
			if (isStopped(context, error)) throw stoppedError();
			try {
				action = await decideAction(context, observations, plan, error.message || "Invalid JSON");
			} catch (secondError: any) {
				if (isStopped(context, secondError)) throw stoppedError();
				steps = appendStep(
					steps,
					{
						type: "observation",
						status: "error",
						title: "工具决策解析失败",
						summary: secondError.message || "模型没有返回有效工具 JSON，转入最终汇总。"
					},
					context.onTraceUpdate
				);
				break;
			}
		}

		if (action.action === "final_answer") {
			steps = appendStep(
				steps,
				{
					type: "final",
					status: "done",
					title: "完成 Agent 汇总",
					summary: "模型判断已有信息足够回答。"
				},
				context.onTraceUpdate
			);
			return { answer: action.answer, trace: steps, observations };
		}

		const result = await runToolStep(
			context,
			steps,
			observations,
			action,
			action.reason || "Agent 正在调用工具。"
		);
		applyResult(result);
	}

	const finalPrompt = buildAgentFinalPrompt(context.userPrompt, observations);
	const answer = await callAgentModel({
		model: context.model,
		settings: context.settings,
		signal: context.signal,
		messages: [
			{
				role: "system",
				content: `${buildAgentPersonaPrompt(
					context.settings
				)}\n\n${MARKDOWN_INSTRUCTION}\n你是信息整理型 Agent，请基于工具结果输出可靠、清晰、带来源的 Markdown 答案。`
			},
			...context.messages,
			{ role: "user", content: finalPrompt }
		]
	});

	steps = appendStep(
		steps,
		{
			type: "final",
			status: "done",
			title: "完成 Agent 汇总",
			summary: observations.length
				? `基于 ${observations.length} 次工具观察生成最终回答。`
				: "未获得额外工具信息，基于当前上下文生成回答。"
		},
		context.onTraceUpdate
	);

	return { answer, trace: steps, observations };
}
