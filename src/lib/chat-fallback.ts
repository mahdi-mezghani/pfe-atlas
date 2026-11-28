type ChatFallbackRow = {
  document_id: string;
  content: string;
};

type ChatModelEnvironment = Record<string, string | undefined>;

function uniqueModels(models: string[]): string[] {
  return Array.from(new Set(models));
}

export function chatInitialModels(provider: string, env: ChatModelEnvironment): (string | undefined)[] {
  if (provider !== "gemini") return [undefined];

  const configuredModels = env.AI_GEMINI_CHAT_INITIAL_MODELS;
  if (configuredModels !== undefined) {
    return uniqueModels(configuredModels.split(",").map((model) => model.trim()).filter(Boolean));
  }

  const defaults = [
    "gemini-3.5-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-3-flash-preview",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
  ];
  const primary = env.AI_GEMINI_CHAT_MODEL || defaults[0];
  return uniqueModels([primary, ...defaults]);
}

export function chatCorrectionModels(provider: string, env: ChatModelEnvironment): (string | undefined)[] {
  if (provider !== "gemini") return [undefined];

  const configuredModels = env.AI_GEMINI_CHAT_CORRECTION_MODELS;
  if (configuredModels !== undefined) {
    return uniqueModels(configuredModels.split(",").map((model) => model.trim()).filter(Boolean));
  }

  const defaults = ["gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash"];
  return uniqueModels([env.AI_GEMINI_CHAT_CORRECTION_MODEL, ...defaults].filter(
    (model): model is string => Boolean(model),
  ));
}

export function validateChatAnswer(answer: string, sourceCount: number): string[] {
  const issues: string[] = [];
  if (!answer.trim()) {
    issues.push("The answer is empty.");
    return issues;
  }

  const citations = Array.from(answer.matchAll(/\bSource\s+(\d+)\b/gi), (match) => Number(match[1]));
  if (citations.length === 0) {
    issues.push("The answer does not cite any retrieved sources.");
  }
  const invalidCitations = Array.from(new Set(citations.filter((citation) => citation < 1 || citation > sourceCount)));
  if (invalidCitations.length > 0) {
    issues.push(`The answer cites source numbers that are not in the retrieved results: ${invalidCitations.join(", ")}.`);
  }

  return issues;
}

export function buildDeterministicChatAnswer(
  rows: ChatFallbackRow[],
  titleFor: (documentId: string) => string,
): string {
  const excerpts = rows.slice(0, 3).map((row, index) => {
    const excerpt = row.content.length > 600 ? `${row.content.slice(0, 600).trimEnd()}…` : row.content;
    return `[Source ${index + 1}] ${titleFor(row.document_id)}: ${excerpt}`;
  });

  return [
    "I couldn't verify a reliable AI-generated answer. Here are the most relevant report excerpts instead; they are quoted evidence, not a synthesized answer:",
    ...excerpts,
  ].join("\n\n");
}
