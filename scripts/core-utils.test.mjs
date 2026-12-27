import assert from "node:assert/strict";
import test from "node:test";

const {
	OLLAMA_API_BASE_URL,
	LEGACY_BROWSER_OLLAMA_API_BASE_URL,
	normalizeOllamaApiBaseUrl,
	toUserOllamaApiBaseUrl
} = await import("../src/lib/constants.ts");
const { isPrivateUrl, safeJsonParse, sanitizeRedirectPath } = await import(
	"../src/lib/utils/index.ts"
);
const { compressContext } = await import("../src/lib/chat/context.ts");

function chunkText(text, chunkSize = 500, overlap = 50) {
	const clean = text
		.replace(/\r\n/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
	if (!clean) return [];
	const chunks = [];
	let start = 0;
	while (start < clean.length) {
		const end = Math.min(start + chunkSize, clean.length);
		chunks.push(clean.slice(start, end));
		start += Math.max(1, chunkSize - overlap);
	}
	return chunks;
}

test("private URL detection blocks local and RFC1918 ranges", () => {
	assert.equal(isPrivateUrl("http://localhost:11434"), true);
	assert.equal(isPrivateUrl("http://127.0.0.1:3000"), true);
	assert.equal(isPrivateUrl("http://127.0.0.2"), true);
	assert.equal(isPrivateUrl("http://192.168.1.10"), true);
	assert.equal(isPrivateUrl("https://api.example.com/v1"), false);
	assert.equal(isPrivateUrl("not a url"), true);
});

test("private URL detection covers IPv6, mapped addresses and special hosts", () => {
	assert.equal(isPrivateUrl("http://[::1]:8080"), true);
	assert.equal(isPrivateUrl("http://[::ffff:127.0.0.1]/"), true);
	assert.equal(isPrivateUrl("http://[fd00::1]/"), true);
	assert.equal(isPrivateUrl("http://[fe80::1]/"), true);
	assert.equal(isPrivateUrl("http://localhost./"), true);
	assert.equal(isPrivateUrl("http://api.localhost/"), true);
	assert.equal(isPrivateUrl("http://intranet/"), true);
	assert.equal(isPrivateUrl("http://2130706433/"), true);
	assert.equal(isPrivateUrl("http://100.64.0.1/"), true);
	assert.equal(isPrivateUrl("http://10.0.0.1/"), true);
	assert.equal(isPrivateUrl("http://172.31.255.255/"), true);
	assert.equal(isPrivateUrl("http://169.254.169.254/latest"), true);
	assert.equal(isPrivateUrl("http://8.8.8.8/"), false);
	assert.equal(isPrivateUrl("https://[2606:4700:4700::1111]/"), false);
});

test("sanitizeRedirectPath only allows internal relative paths", () => {
	assert.equal(sanitizeRedirectPath("/chat/123?x=1"), "/chat/123?x=1");
	assert.equal(sanitizeRedirectPath("//evil.com"), null);
	assert.equal(sanitizeRedirectPath("/\\evil.com"), null);
	assert.equal(sanitizeRedirectPath("https://evil.com"), null);
	assert.equal(sanitizeRedirectPath(null), null);
});

test("safeJsonParse returns fallback for invalid input", () => {
	assert.deepEqual(safeJsonParse('{"ok":true}', {}), { ok: true });
	assert.deepEqual(safeJsonParse("{bad", { ok: false }), { ok: false });
	assert.equal(safeJsonParse(null, "fallback"), "fallback");
});

test("chunkText produces overlapping chunks", () => {
	const chunks = chunkText("abcdefghijklmnopqrstuvwxyz", 10, 2);
	assert.deepEqual(chunks.slice(0, 3), ["abcdefghij", "ijklmnopqr", "qrstuvwxyz"]);
});

test("compressContext keeps all messages when within limit", () => {
	const messages = [{ content: "hello" }, { content: "world" }];
	const result = compressContext(messages, 10, 1000);
	assert.equal(result.messages, messages);
	assert.equal(result.truncated, 0);
});

test("compressContext reports the number of dropped messages", () => {
	const messages = Array.from({ length: 10 }, () => ({ content: "x".repeat(100) }));
	const result = compressContext(messages, 0, 100);
	assert.equal(result.truncated, 9);
	assert.equal(result.messages.length, 1);
	assert.equal(result.messages[0], messages[9]);
});

test("compressContext does not report truncation when only system prompt exceeds budget", () => {
	const messages = [{ content: "short" }];
	const result = compressContext(messages, 10000, 100);
	assert.equal(result.truncated, 0);
	assert.equal(result.messages, messages);
});

test("default Ollama API base is same-origin for cloud deployments", () => {
	assert.equal(OLLAMA_API_BASE_URL, "/api/ollama");
	assert.equal(normalizeOllamaApiBaseUrl(undefined), "/api/ollama");
	assert.equal(normalizeOllamaApiBaseUrl(""), "/api/ollama");
	assert.equal(normalizeOllamaApiBaseUrl(LEGACY_BROWSER_OLLAMA_API_BASE_URL), "/api/ollama");
});

test("default Ollama API base stays hidden from user settings", () => {
	assert.equal(toUserOllamaApiBaseUrl(undefined), "");
	assert.equal(toUserOllamaApiBaseUrl(""), "");
	assert.equal(toUserOllamaApiBaseUrl(OLLAMA_API_BASE_URL), "");
	assert.equal(toUserOllamaApiBaseUrl(LEGACY_BROWSER_OLLAMA_API_BASE_URL), "");
	assert.equal(toUserOllamaApiBaseUrl(" http://server.internal:11434/api/ "), "http://server.internal:11434/api");
});
