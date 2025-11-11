import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import type { AgentInvocationPayload, AgentInvoker } from '../types/agent.js';
import type { IntentParserResult } from '../agents/intentParser.js';
import { intentParserAgent } from '../agents/intentParser.js';
import type { ContextRetrievalResult } from '../agents/contextRetriever.js';
import { retrieveContext } from '../agents/contextRetriever.js';
import type { DraftGenerationResult } from '../agents/draftGenerator.js';
import { generateDraft } from '../agents/draftGenerator.js';
import type { ValidationResult } from '../agents/internalValidator.js';
import { validateXml } from '../agents/internalValidator.js';
import type { GlobalContextCache } from '../context/contextLoader.js';
import { getGlobalContext } from '../context/contextLoader.js';

export interface AgentWorkflowDependencies {
  invoker: AgentInvoker;
  loadContext?: () => Promise<GlobalContextCache>;
}

export interface AgentWorkflowInput extends AgentInvocationPayload {}

export interface AgentWorkflowResult {
  output: string;
  intent?: IntentParserResult | null;
  context?: ContextRetrievalResult | null;
  draft?: DraftGenerationResult | null;
  validation?: ValidationResult | null;
}

export interface AgentWorkflowRunner {
  invoke(input: AgentWorkflowInput): Promise<AgentWorkflowResult>;
}

const AgentState = Annotation.Root({
  messages: Annotation<AgentWorkflowInput['messages']>({
    reducer: (left, right) => left.concat(right),
    default: () => [],
  }),
  sessionId: Annotation<string | null>({
    reducer: (_, update) => update ?? null,
    default: () => null,
  }),
  metadata: Annotation<Record<string, unknown> | null>({
    reducer: (_, update) => update ?? null,
    default: () => null,
  }),
  intent: Annotation<IntentParserResult | null>({
    reducer: (_, update) => update ?? null,
    default: () => null,
  }),
  context: Annotation<ContextRetrievalResult | null>({
    reducer: (_, update) => update ?? null,
    default: () => null,
  }),
  draft: Annotation<DraftGenerationResult | null>({
    reducer: (_, update) => update ?? null,
    default: () => null,
  }),
  validation: Annotation<ValidationResult | null>({
    reducer: (_, update) => update ?? null,
    default: () => null,
  }),
});

type AgentStateType = typeof AgentState.State;

export function createAgentWorkflow(
  deps: AgentWorkflowDependencies,
): AgentWorkflowRunner {
  const loadContext = deps.loadContext ?? getGlobalContext;

  const graphBuilder = new StateGraph(AgentState)
    .addNode('intent_parser', intentNode)
    .addNode('context_retriever', contextNode(loadContext))
    .addNode('draft_generator', draftNode(deps.invoker))
    .addNode('internal_validator', validationNode);

  graphBuilder
    .addEdge(START, 'intent_parser')
    .addEdge('intent_parser', 'context_retriever')
    .addEdge('context_retriever', 'draft_generator')
    .addEdge('draft_generator', 'internal_validator')
    .addEdge('internal_validator', END);

  const compiledGraph = graphBuilder.compile();

  return {
    async invoke(input: AgentWorkflowInput): Promise<AgentWorkflowResult> {
      const initialState: AgentStateType = {
        messages: input.messages,
        sessionId: input.sessionId ?? null,
        metadata: input.metadata ?? null,
        intent: null,
        context: null,
        draft: null,
        validation: null,
      };

      const state = await compiledGraph.invoke(initialState);

      return {
        output: state.draft?.xml ?? '',
        intent: state.intent,
        context: state.context,
        draft: state.draft,
        validation: state.validation,
      };
    },
  };
}

const intentNode = (state: AgentStateType) => {
  const latestUserMessage = [...state.messages]
    .reverse()
    .find((message) => message.role === 'user');

  const prompt = latestUserMessage?.content ?? state.messages.at(-1)?.content;

  let intent: IntentParserResult | null = null;
  if (prompt && prompt.length > 0) {
    const parserInput: { prompt: string; sessionId?: string } = { prompt };
    if (state.sessionId) {
      parserInput.sessionId = state.sessionId;
    }
    intent = intentParserAgent.parse(parserInput);
  }

  return { intent };
};

const contextNode =
  (loadContext: () => Promise<GlobalContextCache>) =>
  async (state: AgentStateType) => {
    const keywords = new Set<string>();
    state.intent?.keywords.forEach((keyword) => keywords.add(keyword));
    state.messages
      .flatMap((message) => message.content.toLowerCase().split(/\W+/))
      .filter(Boolean)
      .slice(-10)
      .forEach((token) => keywords.add(token));

    const cache = await loadContext();
    const context = await retrieveContext(
      cache,
      Array.from(keywords).slice(0, 25),
    );
    return { context };
  };

const draftNode =
  (invoker: AgentInvoker) => async (state: AgentStateType) => {
    const draft = await generateDraft(
      {
        messages: state.messages,
        intent: state.intent ?? null,
        context: state.context ?? null,
        sessionId: state.sessionId,
        metadata: state.metadata,
      },
      { invoker },
    );
    return { draft };
  };

const validationNode = (state: AgentStateType) => {
  const validation = validateXml(state.draft?.xml ?? '');
  return { validation };
};
