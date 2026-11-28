import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDeterministicChatAnswer,
  chatCorrectionModels,
  chatInitialModels,
  validateChatAnswer,
} from "./chat-fallback.ts";

test("chat uses the configured primary then lighter first-pass candidates", () => {
  assert.deepEqual(chatInitialModels("gemini", { AI_GEMINI_CHAT_MODEL: "gemini-primary" }), [
    "gemini-primary",
    "gemini-3.5-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-3-flash-preview",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
  ]);
  assert.deepEqual(chatInitialModels("gemini", {
    AI_GEMINI_CHAT_INITIAL_MODELS: "first, second,first",
  }), ["first", "second"]);
});

test("chat uses stronger correction candidates and preserves non-Gemini provider behavior", () => {
  assert.deepEqual(chatCorrectionModels("gemini", { AI_GEMINI_CHAT_CORRECTION_MODEL: "strongest" }), [
    "strongest",
    "gemini-3.8-flash",
    "gemini-3.7-flash",
    "gemini-3.6-flash",
  ]);
  assert.deepEqual(chatCorrectionModels("gemini", {
    AI_GEMINI_CHAT_CORRECTION_MODELS: "first, second,first",
  }), ["first", "second"]);
  assert.deepEqual(chatInitialModels("openai", {}), [undefined]);
  assert.deepEqual(chatCorrectionModels("openai", {}), [undefined]);
});

test("chat answer validation requires a citation to an available source", () => {
  assert.deepEqual(validateChatAnswer("React was used [Source 1].", 2), []);
  assert.deepEqual(validateChatAnswer("React was used.", 2), [
    "The answer does not cite any retrieved sources.",
  ]);
  assert.deepEqual(validateChatAnswer("React was used [Source 3].", 2), [
    "The answer cites source numbers that are not in the retrieved results: 3.",
  ]);
  assert.deepEqual(validateChatAnswer("", 2), ["The answer is empty."]);
});

test("deterministic chat fallback quotes and labels the top three retrieved sources", () => {
  const rows = [
    { document_id: "one", content: "React is used for the dashboard." },
    { document_id: "two", content: "React powers the report library." },
    { document_id: "three", content: "A React interface supports search." },
    { document_id: "four", content: "This lower-ranked result is omitted." },
  ];

  const answer = buildDeterministicChatAnswer(rows, (id) => `Report ${id}`);

  assert.match(answer, /quoted evidence, not a synthesized answer/);
  assert.match(answer, /\[Source 1\] Report one: React is used for the dashboard\./);
  assert.match(answer, /\[Source 2\] Report two: React powers the report library\./);
  assert.match(answer, /\[Source 3\] Report three: A React interface supports search\./);
  assert.doesNotMatch(answer, /lower-ranked result/);
});

test("deterministic chat fallback bounds long excerpts", () => {
  const content = "x".repeat(700);
  const answer = buildDeterministicChatAnswer([{ document_id: "one", content }], () => "Report");
  const excerpt = answer.split(": ")[1];

  assert.equal(excerpt.length, 601);
  assert.ok(excerpt.endsWith("…"));
});
