/**
 * 上下文压缩：超出 num_ctx 时截断最早的消息
 * 返回截断后的消息列表（不修改原数组）
 */
export function compressContext<T extends { content: string | any }>(
	messages: T[],
	systemPromptChars: number,
	numCtx: number,
	getContentLength: (m: T) => number = (m) =>
		typeof m.content === "string" ? m.content.length : 0
): { messages: T[]; truncated: number } {
	const contextLimit = numCtx ?? 200000;
	let totalChars = messages.reduce((sum, m) => sum + getContentLength(m), 0) + systemPromptChars;
	const estimatedTokens = Math.ceil(totalChars / 2);
	if (estimatedTokens <= contextLimit) return { messages, truncated: 0 };

	let keepFrom = messages.length;
	let runningChars = 0;
	for (let i = messages.length - 1; i >= 0; i--) {
		runningChars += getContentLength(messages[i]);
		if (Math.ceil(runningChars / 2) > contextLimit * 0.85) {
			keepFrom = i + 1;
			break;
		}
	}
	if (keepFrom >= messages.length) return { messages, truncated: 0 };
	return { messages: messages.slice(keepFrom), truncated: keepFrom };
}
