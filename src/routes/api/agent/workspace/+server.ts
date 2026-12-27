import { json } from "@sveltejs/kit";
import { requireAuth, AuthError } from "$lib/server/auth";
import {
	AgentWorkspaceError,
	executeWorkspaceAction,
	getWorkspaceCapabilities
} from "$lib/server/agent-workspace";

export async function GET({ request }: { request: Request }) {
	try {
		requireAuth(request);
		return json(await getWorkspaceCapabilities());
	} catch (error) {
		if (error instanceof AuthError) {
			return json({ error: error.message }, { status: 401 });
		}
		console.error("[Agent 工作区] 获取能力失败:", error);
		return json({ error: "获取 Agent 能力失败" }, { status: 500 });
	}
}

export async function POST({ request }: { request: Request }) {
	try {
		const auth = requireAuth(request);
		const body = await request.json().catch(() => ({}));
		const action = typeof body?.action === "string" ? body.action : "";
		if (!action) return json({ error: "缺少 action" }, { status: 400 });
		const result = await executeWorkspaceAction(auth.username, action, body ?? {});
		return json(result);
	} catch (error) {
		if (error instanceof AuthError) {
			return json({ error: error.message }, { status: 401 });
		}
		if (error instanceof AgentWorkspaceError) {
			return json({ error: error.message }, { status: error.status });
		}
		console.error("[Agent 工作区] 操作失败:", error);
		return json(
			{ error: error instanceof Error ? error.message : "工作区操作失败" },
			{ status: 500 }
		);
	}
}
