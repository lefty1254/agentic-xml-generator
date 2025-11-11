import type {
  AgentInvocationPayload,
  AgentInvoker,
  AgentMessage,
} from '../types/agent.js';
import type { IntentParserResult } from './intentParser.js';
import type { ContextRetrievalResult } from './contextRetriever.js';

export interface DraftGeneratorDependencies {
  invoker: AgentInvoker;
}

export interface DraftGenerationInput {
  messages: AgentMessage[];
  intent: IntentParserResult | null;
  context: ContextRetrievalResult | null;
  sessionId?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface DraftGenerationResult {
  xml: string;
  raw?: unknown;
  metadata?: Record<string, unknown>;
}

export async function generateDraft(
  input: DraftGenerationInput,
  deps: DraftGeneratorDependencies,
): Promise<DraftGenerationResult> {
  const contextBlock = formatContextBlock(input.context);
  const intentLabel = input.intent?.primaryIntent.label ?? 'unknown';

  const systemPrompt = [
    'You are an XML test case generator.',
    'Use the provided rule/step context when relevant.',
    'Respond only with valid XML. Avoid markdown fences or commentary.',
    contextBlock ? `\nContext:\n${contextBlock}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const invocationMessages: AgentMessage[] = [
    { role: 'system', content: systemPrompt },
    ...input.messages,
  ];

  const payload = {
    messages: invocationMessages,
    metadata: {
      ...(input.metadata ?? {}),
      intent: intentLabel,
      sessionId: input.sessionId,
    },
  } as AgentInvocationPayload;

  if (input.sessionId) {
    payload.sessionId = input.sessionId;
  }

  const agentResponse = await deps.invoker(payload);

  return {
    xml: agentResponse.output?.trim() ?? '',
    raw: agentResponse.raw,
    metadata: agentResponse.usage
      ? { usage: agentResponse.usage, intent: intentLabel }
      : { intent: intentLabel },
  };
}

function formatContextBlock(context: ContextRetrievalResult | null) {
  if (!context || context.snippets.length === 0) {
    return '';
  }
  return context.snippets
    .map(
      (snippet, index) =>
        `(${index + 1}) [${snippet.type}] ${snippet.path}\n${snippet.snippet}`,
    )
    .join('\n\n');
}
