import axios from 'axios';
import type {
  AgentCallResult,
  AgentInvocationPayload,
  AgentInvoker,
} from '../types/agent.js';

export interface PrimaryAgentConfig {
  endpoint?: string;
  apiKey?: string;
}

export interface LocalAgentConfig {
  model?: string;
  endpoint?: string;
}

export function createPrimaryAgentInvoker(
  config: PrimaryAgentConfig = {},
): AgentInvoker {
  const { endpoint, apiKey } = config;
  return async function callPrimaryAgent(
    payload: AgentInvocationPayload,
  ): Promise<AgentCallResult> {
    if (!endpoint) {
      throw new Error('Primary agent endpoint is not configured.');
    }

    const response = await axios.post(
      endpoint,
      {
        messages: payload.messages,
        metadata: payload.metadata,
      },
      {
        headers: {
          'content-type': 'application/json',
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        },
      },
    );

    return {
      output: response.data?.output ?? '',
      usage: response.data?.usage,
      raw: response.data,
    };
  };
}

export function createLocalOllamaInvoker(
  config: LocalAgentConfig = {},
): AgentInvoker {
  const {
    model =
      process.env.OLLAMA_MODEL ??
      'qwen2.5-coder:14b',
    endpoint = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434',
  } = config;

  return async function callLocalAgent(
    payload: AgentInvocationPayload,
  ): Promise<AgentCallResult> {
    const prompt = payload.messages
      .map((message) => `[${message.role}] ${message.content}`)
      .join('\n');

    const { data } = await axios.post(`${endpoint}/api/generate`, {
      model,
      prompt,
      stream: false,
    });

    return {
      output: data?.response ?? '',
      raw: data,
    };
  };
}
