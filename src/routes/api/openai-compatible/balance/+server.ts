import { json } from "@sveltejs/kit";
import { requireAuth, AuthError } from "$lib/server/auth";
import { getProviderForUser, isDeepSeekProvider } from "$lib/server/providers";

const REQUEST_TIMEOUT_MS = 15000;

export async function POST({ request }: { request: Request }) {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
	request.signal.addEventListener("abort", () => controller.abort(), { once: true });

	try {
		const auth = requireAuth(request);
		const { providerId } = await request.json();
		if (!providerId || typeof providerId !== "string") {
			return json({ error: "缺少 API 提供商" }, { status: 400 });
		}

		const provider = await getProviderForUser(auth.username, providerId);
		if (!provider) {
			return json({ error: "API 提供商不存在" }, { status: 404 });
		}
		if (!isDeepSeekProvider(provider)) {
			return json({ error: "仅 DeepSeek 提供商支持余额查询" }, { status: 400 });
		}

		const upstream = await fetch(`${provider.baseUrl}/user/balance`, {
			method: "GET",
			signal: controller.signal,
			headers: {
				Authorization: `Bearer ${provider.apiKey}`,
				Accept: "application/json"
			}
		});

		const data = await upstream.json().catch(() => ({}));
		clearTimeout(timeout);
		if (!upstream.ok) {
			return json(
				{ error: data?.error?.message || data?.error || `HTTP ${upstream.status}` },
				{ status: upstream.status }
			);
		}
		return json(data);
	} catch (error) {
		clearTimeout(timeout);
		if (error instanceof AuthError) {
			return json({ error: error.message }, { status: 401 });
		}
		if (error instanceof Error && error.name === "AbortError") {
			return json({ error: "余额查询超时" }, { status: 504 });
		}
		console.error("[DeepSeek 代理] 余额查询失败:", error);
		return json(
			{ error: error instanceof Error ? error.message : "余额查询失败" },
			{ status: 502 }
		);
	}
}
