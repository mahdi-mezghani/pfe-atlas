// Server-only AI helpers.
// Supports Gemini and OpenAI-compatible providers through a shared request flow.
//   AI_PROVIDER            openai | gemini | google | openrouter | anthropic | deepseek | ...
//   AI_BASE_URL            provider base URL
//   AI_API_KEY             OpenAI-style API key / Gemini bearer token
//   AI_GEMINI_API_KEY      Gemini-specific bearer token
//   AI_CHAT_MODEL          OpenAI-compatible chat model override
//   AI_EMBEDDING_MODEL     OpenAI-compatible embedding model override
//   AI_GEMINI_CHAT_MODEL   Gemini first-pass chat model override
//   AI_GEMINI_CHAT_CORRECTION_MODEL  Gemini answer-review/correction model
//   AI_GEMINI_EMBEDDING_MODEL Gemini embedding model override
//   AI_GEMINI_USE_API_KEY   true to send Gemini key as `?key=...` instead of a bearer token
//   AI_GEMINI_CHAT_FALLBACK_MODELS  ordered comma-separated Gemini chat fallback models
//   AI_EMBEDDING_PROVIDER  optional independent embedding provider (e.g. ollama)
//   AI_OLLAMA_BASE_URL     Ollama server URL for local embeddings
//   AI_OLLAMA_EMBEDDING_MODEL Ollama embedding model override
//   AI_OLLAMA_KEEP_ALIVE   time to keep the embedding model loaded after a request
//   AI_OLLAMA_NUM_THREADS  maximum CPU threads used by the Ollama embedding model
//   AI_METADATA_INITIAL_MODEL  lower-cost model for the first metadata pass
//   AI_METADATA_RETRY_MODEL    stronger model for metadata correction
const DEFAULT_OPENAI_BASE = "https://api.openai.com/v1";
const CHAT_REQUEST_TIMEOUT_MS = 30_000;
const MODEL_RATE_LIMIT_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const modelRateLimitCooldowns = new Map<string, number>();

export class ModelRateLimitError extends Error {
  readonly model: string;
  readonly cooldownUntil: number;

  constructor(model: string, cooldownUntil: number) {
    super(`Gemini model ${model} reached its model-specific rate limit; it will be skipped until ${new Date(cooldownUntil).toISOString()}.`);
    this.name = "ModelRateLimitError";
    this.model = model;
    this.cooldownUntil = cooldownUntil;
  }
}

export class ModelCoolingDownError extends Error {
  readonly model: string;
  readonly cooldownUntil: number;

  constructor(model: string, cooldownUntil: number) {
    super(`Gemini model ${model} is cooling down after a model-specific rate limit until ${new Date(cooldownUntil).toISOString()}.`);
    this.name = "ModelCoolingDownError";
    this.model = model;
    this.cooldownUntil = cooldownUntil;
  }
}

function modelCooldownKey(model: string): string {
  return `${provider()}|${base()}|${model}`;
}

export function getModelRateLimitCooldownUntil(model: string, now = Date.now()): number | null {
  const key = modelCooldownKey(model);
  const cooldownUntil = modelRateLimitCooldowns.get(key);
  if (cooldownUntil === undefined) return null;
  if (cooldownUntil <= now) {
    modelRateLimitCooldowns.delete(key);
    return null;
  }
  return cooldownUntil;
}

export function markModelRateLimited(model: string, now = Date.now()): number {
  const cooldownUntil = now + MODEL_RATE_LIMIT_COOLDOWN_MS;
  modelRateLimitCooldowns.set(modelCooldownKey(model), cooldownUntil);
  return cooldownUntil;
}

function omitCoolingDownModels(models: string[], now = Date.now()): string[] {
  return models.filter((model) => {
    const cooldownUntil = getModelRateLimitCooldownUntil(model, now);
    if (cooldownUntil === null) return true;
    console.warn("[ai] skipping model during rate-limit cooldown", {
      model,
      cooldownUntil: new Date(cooldownUntil).toISOString(),
    });
    return false;
  });
}

export function normalizeProvider(value?: string): string {
  const providerValue = (value ?? process.env.AI_PROVIDER ?? "openai").trim().toLowerCase();
  const compact = providerValue.replace(/[\s_-]+/g, "");

  if (["gemini", "google", "googleai", "vertexai"].includes(compact)) {
    return "gemini";
  }

  return compact || "openai";
}

function provider() {
  return normalizeProvider();
}

function embeddingProvider() {
  return normalizeProvider(process.env.AI_EMBEDDING_PROVIDER || provider());
}

function base() {
  if (provider() === "gemini") {
    return process.env.AI_BASE_URL || "https://generativelanguage.googleapis.com";
  }
  return process.env.AI_BASE_URL || DEFAULT_OPENAI_BASE;
}

function isGeminiApiKey(key?: string) {
  return typeof key === "string" && key.startsWith("AIza");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function arrayItem(value: unknown, index: number): unknown {
  return Array.isArray(value) ? value[index] : undefined;
}

function shouldUseGeminiKeyAsQueryParam() {
  const override = process.env.AI_GEMINI_USE_API_KEY?.toLowerCase();
  if (override === "true") return true;
  if (override === "false") return false;

  const key = process.env.AI_GEMINI_API_KEY ?? process.env.AI_API_KEY;
  if (!key) return false;

  return isGeminiApiKey(key);
}

function geminiUrl(path: string) {
  const url = new URL(path, base());
  if (provider() === "gemini" && shouldUseGeminiKeyAsQueryParam()) {
    const key = process.env.AI_GEMINI_API_KEY ?? process.env.AI_API_KEY;
    if (!key) throw new Error("Missing AI_GEMINI_API_KEY / AI_API_KEY for Gemini.");
    url.searchParams.set("key", key);
  }
  return url.toString();
}

function chatModel() {
  if (provider() === "gemini") {
    return process.env.AI_GEMINI_CHAT_MODEL || "gemini-3.5-flash";
  }
  return process.env.AI_CHAT_MODEL || "openai/gpt-5.5";
}

function geminiChatModels(requestedModel?: string): string[] {
  const primary = requestedModel || chatModel();
  const configuredFallbacks = process.env.AI_GEMINI_CHAT_FALLBACK_MODELS;
  const fallbacks = configuredFallbacks === undefined
    ? [
        "gemini-3.6-flash",
        "gemini-3.7-flash",
        "gemini-3.8-flash",
      ]
    : configuredFallbacks.split(",").map((model) => model.trim()).filter(Boolean);
  return Array.from(new Set([primary, ...fallbacks.filter((model) => model !== primary)]));
}

function embeddingModel() {
  if (embeddingProvider() === "ollama") {
    return process.env.AI_OLLAMA_EMBEDDING_MODEL || "qwen3-embedding:latest";
  }
  if (embeddingProvider() === "gemini") {
    return process.env.AI_GEMINI_EMBEDDING_MODEL || "gemini-embedding-2";
  }
  return process.env.AI_EMBEDDING_MODEL || "google/gemini-embedding-2";
}

function ollamaNumThreads(): number {
  const configuredThreads = process.env.AI_OLLAMA_NUM_THREADS;
  if (configuredThreads === undefined || configuredThreads.trim() === "") return 4;
  const numThreads = Number(configuredThreads);
  if (!Number.isSafeInteger(numThreads) || numThreads < 1) {
    throw new Error("AI_OLLAMA_NUM_THREADS must be a positive integer.");
  }
  return numThreads;
}

function headers(): Record<string, string> {
  const apiKey = process.env.AI_API_KEY;
  const geminiKey = process.env.AI_GEMINI_API_KEY;
  const chosenKey = provider() === "gemini" ? geminiKey ?? apiKey : apiKey;
  const useQueryKey = provider() === "gemini" && shouldUseGeminiKeyAsQueryParam();

  if (provider() === "gemini") {
    if (!chosenKey) throw new Error("Missing AI_GEMINI_API_KEY / AI_API_KEY for Gemini.");
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (!useQueryKey) {
      headers.Authorization = `Bearer ${chosenKey}`;
    }
    return headers;
  }

  if (apiKey) {
    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    };
  }

  throw new Error("Missing AI_API_KEY for the configured AI provider.");
}

async function fetchChatWithRetry(
  url: string,
  init: RequestInit,
  timeoutMs = CHAT_REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const retryDelays = [3000];
  const signal = AbortSignal.timeout(timeoutMs);
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(url, { ...init, signal });
    if (![502, 503, 504].includes(response.status) || attempt >= retryDelays.length) return response;

    const retryAfterSeconds = Number(response.headers.get("retry-after"));
    const delay = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
      ? Math.min(retryAfterSeconds * 1000, 10000)
      : retryDelays[attempt];
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        reject(signal.reason ?? new Error("Chat request aborted."));
      };
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      }, delay);
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    });
  }
}

export function buildDeterministicGenerationConfig() {
  return {
    temperature: 0,
    topP: 0.2,
    candidateCount: 1,
    maxOutputTokens: 2048,
  };
}

export function buildGeminiGenerationConfig(jsonSchema?: unknown) {
  return {
    ...buildDeterministicGenerationConfig(),
    ...(jsonSchema === undefined
      ? {}
      : {
          maxOutputTokens: 4096,
          responseMimeType: "application/json",
          responseSchema: jsonSchema,
        }),
  };
}

export type ChatAnswerReview = {
  needsCorrection: boolean;
  issues: string[];
};

export function parseChatAnswerReview(text: string): ChatAnswerReview {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Chat answer review returned invalid JSON.");
  }

  const review = asRecord(parsed);
  if (
    typeof review?.needs_correction !== "boolean" ||
    !Array.isArray(review.issues) ||
    !review.issues.every((issue) => typeof issue === "string")
  ) {
    throw new Error("Chat answer review did not match the expected schema.");
  }

  return { needsCorrection: review.needs_correction, issues: review.issues };
}

function buildGeminiPrompt(messages: ChatMessage[], jsonSchema?: { name: string; schema: unknown }) {
  const content = messages.map((message) => message.content).join("\n\n");

  if (!jsonSchema) return content;

  return `${content}\n\nReturn only valid JSON that conforms to the following schema:\n${JSON.stringify(
    jsonSchema.schema,
    null,
    2,
  )}\n\nDo not include any extra text.`;
}

export function isModelSpecificRateLimit(errorText: string): boolean {
  let error: Record<string, unknown> | null;
  try {
    error = asRecord(asRecord(JSON.parse(errorText))?.error);
  } catch {
    return false;
  }

  const details = Array.isArray(error?.details) ? error.details : [];
  const violations = details.flatMap((detail) => {
    const detailRecord = asRecord(detail);
    return Array.isArray(detailRecord?.violations) ? detailRecord.violations : [];
  });
  const quotaNames = violations.map((violation) => {
    const record = asRecord(violation);
    const quotaId = typeof record?.quotaId === "string" ? record.quotaId : "";
    const quotaMetric = typeof record?.quotaMetric === "string" ? record.quotaMetric : "";
    return `${quotaId} ${quotaMetric}`.toLowerCase().replace(/[\s_-]/g, "");
  });
  const hasModelLimit = quotaNames.some((name) => name.includes("permodel"));
  const hasProjectWideLimit = quotaNames.some((name) => name.includes("perproject") && !name.includes("permodel"));
  return hasModelLimit && !hasProjectWideLimit;
}

export async function embed(inputs: string[]): Promise<number[][]> {
  const out: number[][] = new Array(inputs.length);
  for (let i = 0; i < inputs.length; i += 100) {
    const batch = inputs.slice(i, i + 100);
    let res;
    if (embeddingProvider() === "ollama") {
      const ollamaBase = (process.env.AI_OLLAMA_BASE_URL || "http://localhost:11434").replace(/\/+$/, "");
      res = await fetch(`${ollamaBase}/api/embed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: embeddingModel(),
          input: batch,
          dimensions: 3072,
          keep_alive: process.env.AI_OLLAMA_KEEP_ALIVE || "60s",
          options: { num_thread: ollamaNumThreads() },
        }),
      });
    } else if (embeddingProvider() === "gemini") {
      const modelName = `models/${embeddingModel()}`;
      const body = {
        requests: batch.map((text) => ({
          model: modelName,
          content: { role: "user", parts: [{ text }] },
        })),
      };
      res = await fetch(geminiUrl(`/v1beta/${modelName}:batchEmbedContents`), {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(body),
      });
    } else {
      res = await fetch(`${base()}/embeddings`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ model: embeddingModel(), input: batch }),
      });
    }

    if (!res.ok) {
      throw new Error(`Embedding failed (${res.status}): ${await res.text()}`);
    }

    const response = asRecord(await res.json());
    const data = Array.isArray(response?.embeddings)
      ? response.embeddings
      : Array.isArray(response?.data)
      ? response.data
      : Array.isArray(response?.responses)
      ? response.responses
      : [];

    if (data.length !== batch.length) {
      throw new Error(`Embedding response returned ${data.length} vectors for ${batch.length} inputs.`);
    }

    for (const [index, item] of data.entries()) {
      const itemRecord = asRecord(item);
      const nestedEmbedding = asRecord(itemRecord?.embedding);
      const embedding = Array.isArray(item)
        ? item
        : itemRecord?.values ??
        nestedEmbedding?.values ??
        itemRecord?.embedding ??
        itemRecord?.value;
      if (!embedding || !Array.isArray(embedding)) {
        throw new Error("Unexpected embedding response format.");
      }
      if (!embedding.every((value) => typeof value === "number" && Number.isFinite(value))) {
        throw new Error("Embedding response contains non-numeric vector values.");
      }
      out[i + index] = embedding;
    }
  }
  return out;
}

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

type ChatOptions = {
  model?: string;
  allowModelFallback?: boolean;
  json_schema?: { name: string; schema: unknown };
  timeoutMs?: number;
};

export async function chatWithModel(
  messages: ChatMessage[],
  opts: ChatOptions = {},
): Promise<{ text: string; model: string; finishReason?: string; outputTokens?: number }> {
  if (provider() === "gemini") {
    const systemMessages = messages.filter((message) => message.role === "system");
    const userAndAssistant = messages.filter((message) => message.role !== "system");
    const configuredModels = opts.allowModelFallback === false
      ? [opts.model || chatModel()]
      : geminiChatModels(opts.model);
    const models = omitCoolingDownModels(configuredModels);
    if (models.length === 0) {
      const model = configuredModels[0] ?? chatModel();
      const cooldownUntil = getModelRateLimitCooldownUntil(model);
      if (cooldownUntil !== null) throw new ModelCoolingDownError(model, cooldownUntil);
      throw new Error("All configured Gemini chat models are cooling down after model-specific rate limits.");
    }

    for (let index = 0; index < models.length; index += 1) {
      const model = models[index];
      const body: Record<string, unknown> = {
        model,
        contents: userAndAssistant.map((message) => ({
          role: message.role === "assistant" ? "model" : message.role,
          parts: [{ text: message.content }],
        })),
        generationConfig: buildGeminiGenerationConfig(
          opts.json_schema?.schema === undefined
            ? undefined
            : Object.fromEntries(
                Object.entries(asRecord(opts.json_schema.schema) ?? {})
                  .filter(([key]) => key !== "additionalProperties"),
              ),
        ),
      };

      if (systemMessages.length) {
        body.systemInstruction = {
          parts: [{ text: buildGeminiPrompt(systemMessages, opts.json_schema) }],
        };
      }

      let res: Response;
      try {
        res = await fetchChatWithRetry(geminiUrl(`/v1beta/models/${model}:generateContent`), {
          method: "POST",
          headers: headers(),
          body: JSON.stringify(body),
        }, Math.min(opts.timeoutMs ?? CHAT_REQUEST_TIMEOUT_MS, CHAT_REQUEST_TIMEOUT_MS));
      } catch (error) {
        if (index === models.length - 1) throw error;
        console.warn(`[ai] chat request failed for ${model}; trying ${models[index + 1]}`, {
          reason: error instanceof Error ? error.message : String(error),
        });
        continue;
      }

      if (!res.ok) {
        const errorText = await res.text();
        const modelRateLimited = res.status === 429 && isModelSpecificRateLimit(errorText);
        const cooldownUntil = modelRateLimited ? markModelRateLimited(model) : null;
        const hasFallback = index < models.length - 1;
        const canFallback = hasFallback && (
          res.status === 404 ||
          modelRateLimited ||
          res.status === 503
        );
        if (canFallback) {
          console.warn(`[ai] model ${model} unavailable or model-rate-limited; trying ${models[index + 1]}`, {
            ...(cooldownUntil === null ? {} : { cooldownUntil: new Date(cooldownUntil).toISOString() }),
          });
          continue;
        }
        if (cooldownUntil !== null) throw new ModelRateLimitError(model, cooldownUntil);
        if (res.status === 429) throw new Error(`Gemini rate limit reached for ${model}.`);
        if (res.status === 402) throw new Error("AI credits exhausted. Please add credits to continue.");
        throw new Error(`AI request failed (${res.status}): ${errorText}`);
      }

      const response = asRecord(await res.json());
      const candidate = asRecord(arrayItem(response?.candidates, 0));
      const output = asRecord(arrayItem(response?.output, 0));
      const candidateContent = asRecord(candidate?.content ?? output?.content);
      const parts = Array.isArray(candidateContent?.parts) ? candidateContent.parts : [];
      const partsText = parts
        .map((part) => asRecord(part)?.text)
        .filter((text): text is string => typeof text === "string" && text.length > 0)
        .join(" ");
      const candidateLegacyText = asRecord(arrayItem(candidate?.content, 0))?.text;
      const outputLegacyText = asRecord(arrayItem(output?.content, 0))?.text;
      const candidateText = partsText ||
        (typeof candidateLegacyText === "string" ? candidateLegacyText : "") ||
        (typeof outputLegacyText === "string" ? outputLegacyText : "") ||
        (typeof response?.completion === "string" ? response.completion : "");
      const finishReason = typeof candidate?.finishReason === "string" ? candidate.finishReason : undefined;
      const usageMetadata = asRecord(response?.usageMetadata);
      const outputTokens = typeof usageMetadata?.candidatesTokenCount === "number"
        ? usageMetadata.candidatesTokenCount
        : undefined;
      return {
        text: String(candidateText),
        model,
        ...(finishReason ? { finishReason } : {}),
        ...(outputTokens === undefined ? {} : { outputTokens }),
      };
    }

    throw new Error("No Gemini chat model was available.");
  }

  const model = opts.model ?? chatModel();
  const body: Record<string, unknown> = {
    model,
    messages,
    temperature: 0,
  };
  if (opts.json_schema) {
    body.response_format = {
      type: "json_schema",
      json_schema: {
        name: opts.json_schema.name,
        strict: true,
        schema: opts.json_schema.schema,
      },
    };
  }
  const res = await fetchChatWithRetry(`${base()}/chat/completions`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify(body),
  }, Math.min(opts.timeoutMs ?? CHAT_REQUEST_TIMEOUT_MS, CHAT_REQUEST_TIMEOUT_MS));
  if (!res.ok) {
    const text = await res.text();
    if (res.status === 429) throw new Error("Rate limit reached. Please try again shortly.");
    if (res.status === 402) throw new Error("AI credits exhausted. Please add credits to continue.");
    throw new Error(`AI request failed (${res.status}): ${text}`);
  }
  const response = asRecord(await res.json());
  const choices = Array.isArray(response?.choices) ? response.choices : [];
  const message = asRecord(asRecord(choices[0])?.message);
  const content = message?.content;
  if (content !== undefined && typeof content !== "string") {
    throw new Error("Unexpected chat response format.");
  }
  const finishReason = typeof asRecord(choices[0])?.finish_reason === "string"
    ? asRecord(choices[0])?.finish_reason as string
    : undefined;
  const usage = asRecord(response?.usage);
  const outputTokens = typeof usage?.completion_tokens === "number" ? usage.completion_tokens : undefined;
  return {
    text: content ?? "",
    model,
    ...(finishReason ? { finishReason } : {}),
    ...(outputTokens === undefined ? {} : { outputTokens }),
  };
}

export async function chat(messages: ChatMessage[], opts: ChatOptions = {}): Promise<string> {
  const result = await chatWithModel(messages, opts);
  return result.text;
}

export function vectorLiteral(vec: number[]): string {
  return "[" + vec.join(",") + "]";
}
