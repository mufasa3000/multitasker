import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { Config } from "../src/config/config.ts";
import { createMcpServer } from "../src/mcp/server.ts";
import type { AppServices } from "../src/services/types.ts";

export interface TestClient {
  /** Call a tool; domain failures come back as `{ isError: true }`, not exceptions. */
  callTool(name: string, args?: Record<string, unknown>): ReturnType<Client["callTool"]>;
  /** List every registered tool. */
  listTools(): Promise<Awaited<ReturnType<Client["listTools"]>>["tools"]>;
  /** The server's instructions from the initialize handshake. */
  instructions(): string | undefined;
  close(): Promise<void>;
}

/**
 * Connect an SDK client to a fresh server in-process, using the SDK v2
 * documented approach: `createMcpHandler(...).fetch` behind a
 * StreamableHTTPClientTransport. No socket is opened; the URL is never contacted.
 * (`InMemoryTransport` only links 2025-era instances, so it is not used.)
 */
export async function connectTestClient(
  services: AppServices,
  config: Config,
): Promise<TestClient> {
  const handler = createMcpHandler(() => createMcpServer(services, config));
  const transport = new StreamableHTTPClientTransport(new URL("http://test.local/mcp"), {
    fetch: (url, init) => handler.fetch(new Request(url.toString(), init)),
  });
  const client = new Client(
    { name: "test-harness", version: "1.0.0" },
    { versionNegotiation: { mode: "auto" } },
  );
  await client.connect(transport);
  return {
    callTool: (name, args = {}) => client.callTool({ name, arguments: args }),
    listTools: async () => (await client.listTools()).tools,
    instructions: () => client.getInstructions(),
    close: async () => {
      await client.close();
      await handler.close();
    },
  };
}
