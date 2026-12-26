import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Request, Response } from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import type { AuthContext } from '@twiggy/application';
import { logJson } from '../../observability/logger.js';
import { registerTwiggyTools } from '../tools/register-tools.js';

const DEFAULT_SESSION_IDLE_TTL_MS = 30 * 60 * 1000;
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

interface McpSessionEntry {
  userId: string;
  server: McpServer;
  transport: StreamableHTTPServerTransport;
  createdAt: number;
  lastAccessedAt: number;
}

export function createMcpServerForUser(auth: AuthContext): McpServer {
  const server = new McpServer(
    {
      name: 'twiggy-genie-mcp',
      version: '1.0.0',
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );
  registerTwiggyTools(server, auth);
  return server;
}

export class McpHttpRouter {
  private readonly sessions = new Map<string, McpSessionEntry>();
  private readonly sessionIdleTtlMs: number;
  private readonly sweepTimer: NodeJS.Timeout;

  constructor(sessionIdleTtlMs = DEFAULT_SESSION_IDLE_TTL_MS) {
    this.sessionIdleTtlMs = sessionIdleTtlMs;
    this.sweepTimer = setInterval(() => {
      void this.evictExpiredSessions();
    }, SWEEP_INTERVAL_MS);
    this.sweepTimer.unref();
  }

  get activeSessionCount(): number {
    return this.sessions.size;
  }

  async evictExpiredSessions(now = Date.now()): Promise<number> {
    let evicted = 0;
    for (const [sid, entry] of this.sessions.entries()) {
      if (now - entry.lastAccessedAt >= this.sessionIdleTtlMs) {
        this.sessions.delete(sid);
        await entry.transport.close();
        await entry.server.close();
        evicted += 1;
        logJson('info', 'Evicted idle MCP session', {
          sessionId: sid,
          userId: entry.userId,
        });
      }
    }
    return evicted;
  }

  async handleRequest(req: Request, res: Response): Promise<void> {
    const auth = req.userAuth!;
    const rawSessionId = req.headers['mcp-session-id'];
    const sessionId = typeof rawSessionId === 'string' ? rawSessionId : undefined;

    // Stateless serverless mode (e.g., Vercel Functions where requests may hit different instances)
    const isStateless = process.env.VERCEL === '1' || process.env.MCP_STATELESS === 'true';
    if (isStateless) {
      if (req.method === 'POST') {
        const server = createMcpServerForUser(auth);
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
        });
        res.on('close', () => {
          void transport.close();
          void server.close();
        });
        await server.connect(transport);
        await transport.handleRequest(req as unknown as IncomingMessage, res, req.body);
        return;
      }
      res.status(405).json({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Method not allowed in stateless MCP mode.' },
        id: null,
      });
      return;
    }

    if (sessionId) {
      const existing = this.sessions.get(sessionId);
      if (!existing) {
        res.status(404).json({
          jsonrpc: '2.0',
          error: { code: -32001, message: 'MCP session not found or expired.' },
          id: null,
        });
        return;
      }

      // Per-user isolation: prevent one user from using another user's session ID
      if (existing.userId !== auth.userId) {
        res.status(403).json({
          jsonrpc: '2.0',
          error: { code: -32003, message: 'MCP session does not belong to authenticated user.' },
          id: null,
        });
        return;
      }

      existing.lastAccessedAt = Date.now();
      await existing.transport.handleRequest(req as unknown as IncomingMessage, res, req.body);
      return;
    }

    // No session ID header:
    // If this is a POST initialize request, create a new stateful session.
    if (req.method === 'POST' && isInitializeRequest(req.body)) {
      const server = createMcpServerForUser(auth);
      let initializedSessionId: string | undefined;

      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => crypto.randomUUID(),
        onsessioninitialized: (sid) => {
          initializedSessionId = sid;
          const ts = Date.now();
          this.sessions.set(sid, {
            userId: auth.userId,
            server,
            transport,
            createdAt: ts,
            lastAccessedAt: ts,
          });
          logJson('info', 'MCP session initialized', {
            sessionId: sid,
            userId: auth.userId,
          });
        },
      });

      transport.onclose = () => {
        if (initializedSessionId) {
          this.sessions.delete(initializedSessionId);
        }
      };

      await server.connect(transport);
      await transport.handleRequest(req as unknown as IncomingMessage, res, req.body);
      return;
    }

    // Stateless fallback for direct JSON-RPC calls without Mcp-Session-Id
    if (req.method === 'POST') {
      const server = createMcpServerForUser(auth);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });
      res.on('close', () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req as unknown as IncomingMessage, res, req.body);
      return;
    }

    res.status(400).json({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Bad Request: Mcp-Session-Id header required for GET/DELETE requests.',
      },
      id: null,
    });
  }

  async closeAll(): Promise<void> {
    clearInterval(this.sweepTimer);
    for (const entry of this.sessions.values()) {
      await entry.transport.close();
      await entry.server.close();
    }
    this.sessions.clear();
  }
}
