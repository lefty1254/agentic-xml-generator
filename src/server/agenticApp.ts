import { Buffer } from 'node:buffer';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import { Router, json, type Request, type Response } from 'express';
import { WebSocketServer, type WebSocket } from 'ws';
import type {
  AgentInvocationPayload,
  AgentMessage,
} from '../types/agent.js';
import type { AgentWorkflowRunner } from '../graph/graph.js';
import { SessionManager, type SessionTarget } from './sessionManager.js';

export interface AgenticServiceOptions {
  executors: {
    primary?: AgentWorkflowRunner;
    local?: AgentWorkflowRunner;
    defaultTarget?: SessionTarget;
  };
  sessionManager?: SessionManager;
  wsPath?: string;
  logger?: Pick<Console, 'error' | 'info' | 'warn'>;
}

export interface AgenticService {
  router: ReturnType<typeof Router>;
  attachWebSocketServer(server: HttpServer): WebSocketServer;
  sessionManager: SessionManager;
}

interface PostMessageBody {
  messages: AgentMessage[];
  target?: SessionTarget;
  metadata?: Record<string, unknown>;
  sessionId?: string;
}

interface SessionRequestBody {
  target?: SessionTarget;
  metadata?: Record<string, unknown>;
}

interface SocketPayload extends PostMessageBody {}

const DEFAULT_WS_PATH = '/agent/chat';

export function createAgenticRouter(options: AgenticServiceOptions) {
  return createAgenticService(options).router;
}

export function createAgenticService(
  options: AgenticServiceOptions,
): AgenticService {
  const defaultTarget = resolveDefaultTarget(options.executors);
  const sessionManager =
    options.sessionManager ??
    new SessionManager({
      defaultTarget,
    });
  const router = buildRouter(options, sessionManager, defaultTarget);

  return {
    router,
    sessionManager,
    attachWebSocketServer(server: HttpServer) {
      const wss = new WebSocketServer({
        server,
        path: options.wsPath ?? DEFAULT_WS_PATH,
      });

      wss.on('connection', (socket: WebSocket, request: IncomingMessage) => {
        const sessionId = extractSessionId(request.url);
        if (!sessionId) {
          socket.close(4400, 'sessionId is required');
          return;
        }

        const session = sessionManager.get(sessionId);
        if (!session) {
          socket.close(4401, 'unknown session');
          return;
        }

        socket.on('message', async (raw: unknown) => {
          try {
            const parsed = parseSocketPayload(raw);
            const payload = normalizePayload(parsed);

            sessionManager.appendMessages(sessionId, payload.messages);
            const executor = selectExecutor(
              options.executors,
              session.target,
            );
            const invocation: AgentInvocationPayload = {
              messages: payload.messages,
              sessionId,
            };
            if (payload.metadata !== undefined) {
              invocation.metadata = payload.metadata;
            }
            const result = await executor.invoke(invocation);
            sessionManager.appendMessages(sessionId, [
              {
                role: 'assistant',
                content: result.output,
              },
            ]);

            socket.send(
              JSON.stringify({
                type: 'agent_response',
                sessionId,
                result,
              }),
            );
          } catch (error) {
            options.logger?.error?.('Agent WS message failed', error);
            socket.send(
              JSON.stringify({
                type: 'agent_error',
                message:
                  error instanceof Error
                    ? error.message
                    : 'Unknown agent error.',
              }),
            );
          }
        });
      });

      return wss;
    },
  };
}

function buildRouter(
  options: AgenticServiceOptions,
  sessionManager: SessionManager,
  defaultTarget: SessionTarget,
) {
  const router = Router();
  router.use(json());

  router.post('/agent/messages', async (req: Request, res: Response) => {
    const body = req.body as PostMessageBody;
    try {
      const payload = normalizePayload(body);
      const session = payload.sessionId
        ? sessionManager.get(payload.sessionId)
        : undefined;

      if (payload.sessionId && !session) {
        res.status(404).json({
          ok: false,
          error: 'Session not found or expired.',
        });
        return;
      }

      if (session) {
        sessionManager.appendMessages(session.id, payload.messages);
      }

      const executor = selectExecutor(
        options.executors,
        body.target ?? session?.target ?? defaultTarget,
      );
      const invocation: AgentInvocationPayload = {
        messages: payload.messages,
      };
      if (payload.metadata !== undefined) {
        invocation.metadata = payload.metadata;
      }
      if (payload.sessionId) {
        invocation.sessionId = payload.sessionId;
      }
      const result = await executor.invoke(invocation);

      if (session) {
        sessionManager.appendMessages(session.id, [
          { role: 'assistant', content: result.output },
        ]);
      }

      res.json({
        ok: true,
        target: session?.target ?? body.target ?? defaultTarget,
        result,
      });
    } catch (error) {
      options.logger?.error?.('Agentic POST /agent/messages failed', error);
      res.status(400).json({
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : 'Unknown parser service error.',
      });
    }
  });

  router.post('/agent/session', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as SessionRequestBody;
    const session = sessionManager.createSession(
      normalizeTarget(body.target) ?? defaultTarget,
      body.metadata,
    );
    res.json({
      ok: true,
      session: {
        sessionId: session.id,
        target: session.target,
        wsPath: options.wsPath ?? DEFAULT_WS_PATH,
        expiresAt: session.expiresAt,
      },
    });
  });

  return router;
}

function selectExecutor(
  registry: AgenticServiceOptions['executors'],
  requestedTarget?: SessionTarget,
): AgentWorkflowRunner {
  const target = normalizeTarget(requestedTarget) ?? resolveDefaultTarget(registry);
  if (target === 'primary' && registry.primary) {
    return registry.primary;
  }
  if (target === 'local' && registry.local) {
    return registry.local;
  }
  throw new Error(`No agent executor configured for target "${target}".`);
}

function normalizePayload(body: PostMessageBody): AgentInvocationPayload {
  if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
    throw new Error('Expected a non-empty "messages" array.');
  }

  const messages: AgentMessage[] = body.messages.map((message, index) => {
    if (
      !message ||
      typeof message.role !== 'string' ||
      typeof message.content !== 'string'
    ) {
      throw new Error(`Message at index ${index} is invalid.`);
    }
    return {
      role: message.role,
      content: message.content,
    };
  });

  const payload: AgentInvocationPayload = {
    messages,
  };

  if (body.metadata !== undefined) {
    payload.metadata = body.metadata;
  }

  if (body.sessionId) {
    payload.sessionId = body.sessionId;
  }

  return payload;
}

function parseSocketPayload(raw: unknown): SocketPayload {
  const decoded = decodeSocketPayload(raw);
  const parsed = JSON.parse(decoded);
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('Invalid WebSocket payload.');
  }
  return parsed as SocketPayload;
}

function decodeSocketPayload(raw: unknown): string {
  if (typeof raw === 'string') {
    return raw;
  }
  if (raw instanceof Buffer) {
    return raw.toString('utf8');
  }
  if (Array.isArray(raw)) {
    return Buffer.concat(raw as Buffer[]).toString('utf8');
  }
  if (raw instanceof ArrayBuffer) {
    return Buffer.from(new Uint8Array(raw)).toString('utf8');
  }
  throw new Error('Unsupported WebSocket payload type.');
}

function normalizeTarget(target?: SessionTarget) {
  if (target === 'primary' || target === 'local') {
    return target;
  }
  return undefined;
}

function resolveDefaultTarget(
  registry: AgenticServiceOptions['executors'],
): SessionTarget {
  if (registry.defaultTarget) {
    return registry.defaultTarget;
  }
  if (registry.primary) {
    return 'primary';
  }
  if (registry.local) {
    return 'local';
  }
  throw new Error('No agent executors configured.');
}

function extractSessionId(url: string | undefined | null) {
  if (!url) {
    return undefined;
  }
  const searchParams = new URL(url, 'http://localhost').searchParams;
  return searchParams.get('sessionId') ?? undefined;
}
