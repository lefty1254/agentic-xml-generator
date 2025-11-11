import { randomUUID } from 'node:crypto';
import type { AgentMessage } from '../types/agent.js';

export type SessionTarget = 'primary' | 'local';

export interface SessionState {
  id: string;
  target: SessionTarget;
  messages: AgentMessage[];
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  metadata?: Record<string, unknown>;
}

export interface SessionManagerOptions {
  ttlMs?: number;
  defaultTarget?: SessionTarget;
  maxSessions?: number;
}

export class SessionManager {
  private readonly sessions = new Map<string, SessionState>();
  private readonly ttlMs: number;
  private readonly defaultTarget: SessionTarget;
  private readonly maxSessions: number;

  constructor(options: SessionManagerOptions = {}) {
    this.ttlMs = options.ttlMs ?? 15 * 60 * 1000;
    this.defaultTarget = options.defaultTarget ?? 'primary';
    this.maxSessions = options.maxSessions ?? 500;
  }

  createSession(target?: SessionTarget, metadata?: Record<string, unknown>) {
    this.pruneExpired();
    if (this.sessions.size >= this.maxSessions) {
      const oldest = [...this.sessions.values()].sort(
        (a, b) => a.updatedAt - b.updatedAt,
      )[0];
      if (oldest) {
        this.sessions.delete(oldest.id);
      }
    }

    const now = Date.now();
    const session: SessionState = {
      id: randomUUID(),
      target: target ?? this.defaultTarget,
      messages: [],
      createdAt: now,
      updatedAt: now,
      expiresAt: now + this.ttlMs,
    };

    if (metadata !== undefined) {
      session.metadata = metadata;
    }
    this.sessions.set(session.id, session);
    return session;
  }

  get(sessionId: string) {
    const session = this.sessions.get(sessionId);
    if (!session) {
      return undefined;
    }
    if (session.expiresAt < Date.now()) {
      this.sessions.delete(sessionId);
      return undefined;
    }
    return session;
  }

  touch(sessionId: string) {
    const session = this.get(sessionId);
    if (!session) {
      return undefined;
    }
    session.updatedAt = Date.now();
    session.expiresAt = session.updatedAt + this.ttlMs;
    return session;
  }

  appendMessages(sessionId: string, messages: AgentMessage[]) {
    const session = this.touch(sessionId);
    if (!session) {
      return undefined;
    }
    session.messages.push(...messages);
    return session;
  }

  destroy(sessionId: string) {
    this.sessions.delete(sessionId);
  }

  listSessions() {
    this.pruneExpired();
    return [...this.sessions.values()];
  }

  private pruneExpired() {
    const now = Date.now();
    for (const [id, session] of this.sessions) {
      if (session.expiresAt < now) {
        this.sessions.delete(id);
      }
    }
  }
}
