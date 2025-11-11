export type AgentRole = 'system' | 'user' | 'assistant' | 'tool' | string;

export interface AgentMessage {
  role: AgentRole;
  content: string;
}

export interface AgentInvocationPayload {
  messages: AgentMessage[];
  metadata?: Record<string, unknown>;
  sessionId?: string;
}

export interface AgentCallResult {
  output: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
  };
  raw?: unknown;
}

export type AgentInvoker = (
  payload: AgentInvocationPayload,
) => Promise<AgentCallResult>;
