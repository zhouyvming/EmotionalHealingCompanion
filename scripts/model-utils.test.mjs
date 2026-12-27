import assert from "node:assert/strict";
import test from "node:test";

const { reconcileSelectedModels } = await import("../src/lib/chat/model-utils.ts");

test("reconcileSelectedModels keeps models that are still available", () => {
	const available = ["DeepSeek/deepseek-flash", "DeepSeek/deepseek-v4-pro", "qwen2.5:7b"];
	const result = reconcileSelectedModels(["DeepSeek/deepseek-flash", "qwen2.5:7b"], available);
	assert.deepEqual(result.models, ["DeepSeek/deepseek-flash", "qwen2.5:7b"]);
	assert.deepEqual(result.changed, []);
});

test("reconcileSelectedModels maps a retired model to its closest model at the same provider", () => {
	const available = [
		"DeepSeek/deepseek-flash",
		"DeepSeek/deepseek-v4-pro",
		"Other/deepseek-v4-flash"
	];
	const result = reconcileSelectedModels(["DeepSeek/deepseek-v4-flash"], available);
	assert.deepEqual(result.models, ["DeepSeek/deepseek-flash"]);
	assert.deepEqual(result.changed, [
		{ from: "DeepSeek/deepseek-v4-flash", to: "DeepSeek/deepseek-flash" }
	]);
});

test("reconcileSelectedModels prefers the matching variant regardless of list order", () => {
	const available = ["DeepSeek/deepseek-v4-pro", "DeepSeek/deepseek-flash"];
	const result = reconcileSelectedModels(["DeepSeek/deepseek-v4-flash"], available);
	assert.deepEqual(result.models, ["DeepSeek/deepseek-flash"]);
});

test("reconcileSelectedModels falls back to another configured third-party provider", () => {
	const available = ["Other/chat-basic", "Other/foo-flash"];
	const result = reconcileSelectedModels(["Removed/foo-flash"], available);
	assert.deepEqual(result.models, ["Other/foo-flash"]);
	assert.deepEqual(result.changed, [{ from: "Removed/foo-flash", to: "Other/foo-flash" }]);
});

test("reconcileSelectedModels leaves local and Ollama models untouched when missing", () => {
	const available = ["DeepSeek/deepseek-flash"];
	const result = reconcileSelectedModels(["local/my-model", "qwen2.5:7b", ""], available);
	assert.deepEqual(result.models, ["local/my-model", "qwen2.5:7b", ""]);
	assert.deepEqual(result.changed, []);
});

test("reconcileSelectedModels keeps the original selection when no models are available", () => {
	const result = reconcileSelectedModels(["DeepSeek/deepseek-v4-flash"], []);
	assert.deepEqual(result.models, ["DeepSeek/deepseek-v4-flash"]);
	assert.deepEqual(result.changed, []);
});
