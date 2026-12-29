import crypto from "node:crypto";
import type http from "node:http";
import { getDbClient } from "./db.js";
import {
  defineOntology,
  deleteNode,
  getNodeDetails,
  getOntology,
  getStats,
  linkNodes,
  recall,
  remember,
  searchNodes,
} from "./graph.js";
import {
  appendMessage,
  createConversation,
  getConversation,
  listConversations,
} from "./conversations.js";

// In-memory short-lived OAuth codes & tokens (also accepts raw amk_... keys directly)
interface AuthCodeRecord {
  code: string;
  apiKey: string;
  agentName: string;
  redirectUri: string;
  codeChallenge?: string;
  codeChallengeMethod?: string;
  expiresAt: number;
}

const authCodes = new Map<string, AuthCodeRecord>();
const accessTokens = new Map<string, { apiKey: string; agentName: string; expiresAt: number }>();

const OAUTH_CLIENT_ID = process.env.MCP_OAUTH_CLIENT_ID || "aimcp";
const OAUTH_CLIENT_SECRET = process.env.MCP_OAUTH_CLIENT_SECRET || "aimcp-secret";

function getBaseUrl(req: http.IncomingMessage): string {
  const protoHeader = req.headers["x-forwarded-proto"];
  const proto = typeof protoHeader === "string" ? protoHeader.split(",")[0].trim() : "http";
  const hostHeader = req.headers["x-forwarded-host"] || req.headers.host || "localhost:3000";
  const host = typeof hostHeader === "string" ? hostHeader.split(",")[0].trim() : "localhost:3000";
  return `${proto}://${host}`;
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown, extraHeaders: Record<string, string> = {}): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-AIMCP-Key, Mcp-Session-Id",
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function readRawBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
    req.on("error", reject);
  });
}

async function validateApiKey(rawKey: string): Promise<{ valid: boolean; agentName: string; apiKey: string }> {
  const key = rawKey.trim();
  if (!key) return { valid: false, agentName: "", apiKey: "" };

  // Check issued OAuth access token first
  const tok = accessTokens.get(key);
  if (tok && tok.expiresAt > Date.now()) {
    return { valid: true, agentName: tok.agentName, apiKey: tok.apiKey };
  }

  // Otherwise validate raw amk_... key against database
  const client = getDbClient();
  const res = await client.execute({
    sql: `SELECT id, agent_name FROM agent_keys WHERE api_key = ? AND revoked = 0 LIMIT 1`,
    args: [key],
  });
  if (res.rows.length === 0) {
    return { valid: false, agentName: "", apiKey: "" };
  }
  const id = String(res.rows[0].id);
  const agentName = String(res.rows[0].agent_name || "agent");
  await client.execute({
    sql: `UPDATE agent_keys SET last_used_at = ? WHERE id = ?`,
    args: [Date.now(), id],
  });
  return { valid: true, agentName, apiKey: key };
}

function extractToken(req: http.IncomingMessage, url: URL): string {
  const auth = req.headers.authorization;
  if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  const headerKey = req.headers["x-aimcp-key"];
  if (typeof headerKey === "string" && headerKey.trim()) {
    return headerKey.trim();
  }
  const queryKey = url.searchParams.get("key") || url.searchParams.get("token");
  return queryKey?.trim() || "";
}

function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderAuthorizePage(params: {
  redirectUri: string;
  state: string;
  clientId: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  error?: string;
}): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Authorize AIMCP Access</title>
  <style>
    body { margin:0; min-height:100vh; display:grid; place-items:center; background:#f6f7fa; color:#0f172a; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; padding:20px; }
    .card { width:100%; max-width:420px; background:#fff; border:1px solid #e1e6ee; border-radius:14px; padding:26px; box-shadow:0 12px 32px rgba(15,23,42,.08); }
    .badge { display:inline-block; font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:.06em; color:#4f46e5; background:#eef2ff; padding:3px 9px; border-radius:999px; margin-bottom:10px; }
    h1 { font-size:20px; margin:0 0 6px; }
    p { font-size:13.5px; color:#64748b; margin:0 0 18px; line-height:1.5; }
    label { display:block; font-size:12px; font-weight:600; color:#475569; margin-bottom:6px; }
    input[type="text"], input[type="password"] { width:100%; box-sizing:border-box; padding:10px 12px; border:1px solid #cbd5e1; border-radius:8px; font-size:13.5px; font-family:ui-monospace,Consolas,monospace; outline:none; }
    input:focus { border-color:#4f46e5; box-shadow:0 0 0 3px rgba(79,70,229,.15); }
    button { width:100%; margin-top:16px; padding:11px; border:none; border-radius:9px; background:#4f46e5; color:#fff; font-size:14px; font-weight:600; cursor:pointer; }
    button:hover { background:#4338ca; }
    .err { background:#fef2f2; color:#dc2626; border:1px solid #fecaca; border-radius:8px; padding:9px 11px; font-size:12.5px; margin-bottom:14px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">AIMCP Authorization</div>
    <h1>Connect AI Client</h1>
    <p>Paste your <code>amk_…</code> agent key from <strong>Connect &amp; Keys</strong> to grant access to your personal memory hub.</p>
    ${params.error ? `<div class="err">${escapeHtml(params.error)}</div>` : ""}
    <form method="POST" action="/oauth/authorize">
      <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirectUri)}" />
      <input type="hidden" name="state" value="${escapeHtml(params.state)}" />
      <input type="hidden" name="client_id" value="${escapeHtml(params.clientId)}" />
      <input type="hidden" name="code_challenge" value="${escapeHtml(params.codeChallenge)}" />
      <input type="hidden" name="code_challenge_method" value="${escapeHtml(params.codeChallengeMethod)}" />
      <label for="token">Agent Key (amk_…)</label>
      <input id="token" name="token" type="text" placeholder="amk_..." required autofocus />
      <button type="submit">Approve Access</button>
    </form>
  </div>
</body>
</html>`;
}

// MCP tool definitions (JSON Schema for Streamable HTTP clients)
export const MCP_TOOL_DEFINITIONS = [
  {
    name: "memory_remember",
    description: "Save facts, decisions, preferences, entities, and connected links into personal memory.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "What should be remembered." },
        label: { type: "string", description: "Optional short title." },
        source_agent: { type: "string", description: "AI agent name (e.g. gemini, antigravity, claude)." },
        importance: { type: "number", minimum: 0, maximum: 1 },
        decay_protected: { type: "boolean" },
        entities: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              type: { type: "string" },
              summary: { type: "string" },
            },
            required: ["name"],
          },
        },
        relations: {
          type: "array",
          items: {
            type: "object",
            properties: {
              source: { type: "string" },
              source_type: { type: "string" },
              target: { type: "string" },
              target_type: { type: "string" },
              relation: { type: "string" },
              context: { type: "string" },
            },
            required: ["source", "target", "relation"],
          },
        },
      },
      required: ["text"],
    },
  },
  {
    name: "memory_recall",
    description: "Multi-hop associative recall across linked memories with latency reporting.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        depth: { type: "integer", minimum: 1, maximum: 5 },
        top_k: { type: "integer", minimum: 1, maximum: 50 },
      },
      required: ["query"],
    },
  },
  {
    name: "memory_search",
    description: "Search saved memories by keyword or category.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        type: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 100 },
      },
    },
  },
  {
    name: "memory_link",
    description: "Create or strengthen a directed link between two items.",
    inputSchema: {
      type: "object",
      properties: {
        source: { type: "string" },
        source_type: { type: "string" },
        target: { type: "string" },
        target_type: { type: "string" },
        relation: { type: "string" },
        context: { type: "string" },
      },
      required: ["source", "target", "relation"],
    },
  },
  {
    name: "memory_get_node",
    description: "Inspect one memory item with all incoming and outgoing links.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        name: { type: "string" },
        type: { type: "string" },
      },
    },
  },
  {
    name: "memory_delete_node",
    description: "Remove a memory item and its attached links.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
  },
  {
    name: "memory_get_ontology",
    description: "List all available memory types and relationship labels.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "memory_define_ontology",
    description: "Add or update custom memory types and relationship labels.",
    inputSchema: {
      type: "object",
      properties: {
        types: { type: "array", items: { type: "object" } },
        relations: { type: "array", items: { type: "object" } },
      },
    },
  },
  {
    name: "memory_stats",
    description: "Summarize total memories, links, episodes, and active agents.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "convo_start",
    description: "Start a new conversation thread tagged with the active AI agent.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        source_agent: { type: "string" },
        summary: { type: "string" },
      },
      required: ["title"],
    },
  },
  {
    name: "convo_log",
    description: "Append a message to an existing conversation thread.",
    inputSchema: {
      type: "object",
      properties: {
        conversation_id: { type: "string" },
        role: { type: "string", enum: ["user", "assistant", "system", "tool"] },
        content: { type: "string" },
      },
      required: ["conversation_id", "role", "content"],
    },
  },
  {
    name: "convo_list",
    description: "List or search saved conversation threads.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" } },
    },
  },
  {
    name: "convo_read",
    description: "Read the full message history of a conversation thread.",
    inputSchema: {
      type: "object",
      properties: { conversation_id: { type: "string" } },
      required: ["conversation_id"],
    },
  },
];

async function executeTool(name: string, args: Record<string, unknown>, agentName: string): Promise<unknown> {
  switch (name) {
    case "memory_remember":
      return remember({
        ...(args as unknown as Parameters<typeof remember>[0]),
        source_agent: String(args.source_agent || agentName || "remote-mcp"),
      });
    case "memory_recall":
      return recall(args as unknown as Parameters<typeof recall>[0]);
    case "memory_search":
      return searchNodes(args as { query?: string; type?: string; limit?: number });
    case "memory_link":
      return linkNodes({
        ...(args as unknown as Parameters<typeof linkNodes>[0]),
        source_agent: String(args.source_agent || agentName || "remote-mcp"),
      });
    case "memory_get_node":
      return (await getNodeDetails(args as { id?: string; name?: string; type?: string })) ?? { error: "Node not found" };
    case "memory_delete_node":
      return deleteNode(String(args.id || ""));
    case "memory_get_ontology":
      return getOntology();
    case "memory_define_ontology":
      return defineOntology(args as Parameters<typeof defineOntology>[0]);
    case "memory_stats":
      return getStats();
    case "convo_start":
      return createConversation({
        title: String(args.title || "Untitled conversation"),
        source_agent: String(args.source_agent || agentName || "remote-mcp"),
        summary: typeof args.summary === "string" ? args.summary : undefined,
      });
    case "convo_log":
      return appendMessage(String(args.conversation_id || ""), String(args.role || "user"), String(args.content || ""));
    case "convo_list":
      return { conversations: await listConversations(typeof args.query === "string" ? args.query : undefined) };
    case "convo_read":
      return (await getConversation(String(args.conversation_id || ""))) ?? { error: "Conversation not found" };
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

export async function handleOAuthOrMcpRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL
): Promise<boolean> {
  const pathname = url.pathname;
  const method = req.method || "GET";
  const baseUrl = getBaseUrl(req);

  // 1. OAuth 2.0 Protected Resource Metadata (RFC 9728)
  if (pathname === "/.well-known/oauth-protected-resource" && method === "GET") {
    sendJson(res, 200, {
      resource: `${baseUrl}/mcp`,
      authorization_servers: [baseUrl],
      bearer_methods_supported: ["header"],
      scopes_supported: ["read", "write"],
    });
    return true;
  }

  // 2. OAuth 2.0 Authorization Server Metadata (RFC 8414)
  if (pathname === "/.well-known/oauth-authorization-server" && method === "GET") {
    sendJson(res, 200, {
      issuer: baseUrl,
      authorization_endpoint: `${baseUrl}/oauth/authorize`,
      token_endpoint: `${baseUrl}/oauth/token`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported: ["S256", "plain"],
      token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic", "none"],
      scopes_supported: ["read", "write"],
    });
    return true;
  }

  // 3. OAuth Authorize Popup (GET)
  if (pathname === "/oauth/authorize" && method === "GET") {
    const html = renderAuthorizePage({
      redirectUri: url.searchParams.get("redirect_uri") || "",
      state: url.searchParams.get("state") || "",
      clientId: url.searchParams.get("client_id") || OAUTH_CLIENT_ID,
      codeChallenge: url.searchParams.get("code_challenge") || "",
      codeChallengeMethod: url.searchParams.get("code_challenge_method") || "",
    });
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
    return true;
  }

  // 4. OAuth Authorize Submit (POST)
  if (pathname === "/oauth/authorize" && method === "POST") {
    const raw = await readRawBody(req);
    const form = new URLSearchParams(raw);
    const token = (form.get("token") || "").trim();
    const redirectUri = (form.get("redirect_uri") || "").trim();
    const state = (form.get("state") || "").trim();
    const clientId = (form.get("client_id") || OAUTH_CLIENT_ID).trim();
    const codeChallenge = (form.get("code_challenge") || "").trim();
    const codeChallengeMethod = (form.get("code_challenge_method") || "").trim();

    const check = await validateApiKey(token);
    if (!check.valid) {
      const html = renderAuthorizePage({
        redirectUri,
        state,
        clientId,
        codeChallenge,
        codeChallengeMethod,
        error: "Invalid or revoked agent key. Copy an active amk_… key from Connect & Keys.",
      });
      res.writeHead(401, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
      return true;
    }

    const code = `amc_${crypto.randomBytes(20).toString("base64url")}`;
    authCodes.set(code, {
      code,
      apiKey: check.apiKey,
      agentName: check.agentName,
      redirectUri,
      codeChallenge: codeChallenge || undefined,
      codeChallengeMethod: codeChallengeMethod || undefined,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });

    if (redirectUri) {
      const target = new URL(redirectUri);
      target.searchParams.set("code", code);
      if (state) target.searchParams.set("state", state);
      res.writeHead(302, { Location: target.toString() });
      res.end();
      return true;
    }

    sendJson(res, 200, { code, state, message: "Authorized successfully." });
    return true;
  }

  // 5. OAuth Token Exchange (POST /oauth/token)
  if (pathname === "/oauth/token" && method === "POST") {
    const raw = await readRawBody(req);
    const contentType = String(req.headers["content-type"] || "");
    let code = "";
    let codeVerifier = "";
    if (contentType.includes("application/json")) {
      const parsed = JSON.parse(raw || "{}") as Record<string, string>;
      code = parsed.code || "";
      codeVerifier = parsed.code_verifier || "";
    } else {
      const form = new URLSearchParams(raw);
      code = form.get("code") || "";
      codeVerifier = form.get("code_verifier") || "";
    }

    const rec = authCodes.get(code);
    if (!rec || rec.expiresAt < Date.now()) {
      sendJson(res, 400, { error: "invalid_grant", error_description: "Authorization code is invalid or expired." });
      return true;
    }

    if (rec.codeChallenge && codeVerifier) {
      const expected =
        rec.codeChallengeMethod === "S256"
          ? crypto.createHash("sha256").update(codeVerifier).digest("base64url")
          : codeVerifier;
      if (expected !== rec.codeChallenge) {
        sendJson(res, 400, { error: "invalid_grant", error_description: "PKCE verification failed." });
        return true;
      }
    }

    authCodes.delete(code);
    const accessToken = `amt_${crypto.randomBytes(24).toString("base64url")}`;
    accessTokens.set(accessToken, {
      apiKey: rec.apiKey,
      agentName: rec.agentName,
      expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
    });

    sendJson(res, 200, {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: 30 * 24 * 60 * 60,
      scope: "read write",
    });
    return true;
  }

  // 6. Remote MCP Endpoint (/mcp)
  if (pathname === "/mcp") {
    if (method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization, X-AIMCP-Key, Mcp-Session-Id",
      });
      res.end();
      return true;
    }

    const token = extractToken(req, url);
    const auth = await validateApiKey(token);
    if (!auth.valid) {
      sendJson(
        res,
        401,
        { error: "unauthorized", message: "Valid AIMCP key required." },
        {
          "WWW-Authenticate": `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`,
        }
      );
      return true;
    }

    if (method === "GET") {
      sendJson(res, 200, {
        ok: true,
        name: "aimcp-memory",
        version: "1.0.0",
        agent: auth.agentName,
        tools_count: MCP_TOOL_DEFINITIONS.length,
      });
      return true;
    }

    if (method === "DELETE") {
      res.writeHead(204);
      res.end();
      return true;
    }

    if (method === "POST") {
      const raw = await readRawBody(req);
      let body: { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
      try {
        body = JSON.parse(raw || "{}");
      } catch {
        sendJson(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
        return true;
      }

      const id = body.id ?? null;
      const rpcMethod = body.method || "";

      if (rpcMethod === "notifications/initialized" || rpcMethod === "initialized") {
        res.writeHead(202);
        res.end();
        return true;
      }

      if (rpcMethod === "initialize") {
        const clientProto = typeof body.params?.protocolVersion === "string"
          ? body.params.protocolVersion
          : "2024-11-05";
        sendJson(res, 200, {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: clientProto,
            capabilities: { tools: {} },
            serverInfo: { name: "aimcp-memory", version: "1.0.0" },
          },
        });
        return true;
      }

      if (rpcMethod === "ping") {
        sendJson(res, 200, { jsonrpc: "2.0", id, result: {} });
        return true;
      }

      if (rpcMethod === "tools/list") {
        sendJson(res, 200, {
          jsonrpc: "2.0",
          id,
          result: { tools: MCP_TOOL_DEFINITIONS },
        });
        return true;
      }

      if (rpcMethod === "tools/call") {
        const toolName = String(body.params?.name || "");
        const toolArgs = (body.params?.arguments as Record<string, unknown>) || {};
        try {
          const result = await executeTool(toolName, toolArgs, auth.agentName);
          sendJson(res, 200, {
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
            },
          });
        } catch (err) {
          sendJson(res, 200, {
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [{ type: "text", text: err instanceof Error ? err.message : "Tool execution failed" }],
            },
          });
        }
        return true;
      }

      sendJson(res, 404, {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${rpcMethod}` },
      });
      return true;
    }
  }

  return false;
}

export const OAUTH_DEFAULTS = {
  clientId: OAUTH_CLIENT_ID,
  clientSecret: OAUTH_CLIENT_SECRET,
};
