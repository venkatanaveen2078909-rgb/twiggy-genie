import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { jsonSchema, tool, type ToolSet } from 'ai';
import { loadConfig } from '@twiggy/config';

export interface McpToolTrace {
  toolName: string;
  args: unknown;
  result: unknown;
  isError: boolean;
  durationMs: number;
}

export interface ConnectedMcpToolset {
  tools: ToolSet;
  traces: McpToolTrace[];
  close: () => Promise<void>;
}

/**
 * Connects to the real `/mcp` Streamable HTTP endpoint using the authenticated
 * user's bearer JWT and exposes its discovered tools as Vercel AI SDK tools.
 */
export async function connectUserMcpTools(
  bearerToken: string,
  mcpUrl?: string
): Promise<ConnectedMcpToolset> {
  const config = loadConfig();
  const targetUrl = new URL(mcpUrl ?? config.MCP_SERVER_URL);

  const client = new Client(
    { name: 'twiggy-genie-web-agent', version: '1.0.0' },
    { capabilities: {} }
  );

  const transport = new StreamableHTTPClientTransport(targetUrl, {
    requestInit: {
      headers: {
        Authorization: `Bearer ${bearerToken}`,
      },
    },
  });

  await client.connect(transport);
  const { tools: mcpTools } = await client.listTools();

  const traces: McpToolTrace[] = [];
  const toolSet: ToolSet = {};

  for (const mcpTool of mcpTools) {
    const schemaObj = (mcpTool.inputSchema ?? {
      type: 'object',
      properties: {},
    }) as Record<string, unknown>;

    toolSet[mcpTool.name] = tool({
      description: mcpTool.description ?? mcpTool.name,
      inputSchema: jsonSchema(schemaObj as Parameters<typeof jsonSchema>[0]),
      execute: async (args) => {
        const start = performance.now();
        const callResult = await client.callTool({
          name: mcpTool.name,
          arguments: (args ?? {}) as Record<string, unknown>,
        });
        const durationMs = Math.round((performance.now() - start) * 100) / 100;
        const isError = Boolean(callResult.isError);
        const payload =
          callResult.structuredContent ??
          (() => {
            const firstText = Array.isArray(callResult.content)
              ? callResult.content.find((c) => c.type === 'text')
              : undefined;
            if (firstText && 'text' in firstText) {
              try {
                return JSON.parse(firstText.text);
              } catch {
                return firstText.text;
              }
            }
            return callResult;
          })();

        traces.push({
          toolName: mcpTool.name,
          args,
          result: payload,
          isError,
          durationMs,
        });

        return payload;
      },
    });
  }

  return {
    tools: toolSet,
    traces,
    close: async () => {
      await transport.close();
      await client.close();
    },
  };
}
