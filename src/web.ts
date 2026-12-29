import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getDbClient, initializeSchema } from "./db.js";
import {
  defineOntology,
  deleteNode,
  getNodeDetails,
  getOntology,
  getStats,
  linkNodes,
  recall,
  remember,
} from "./graph.js";
import {
  MCP_TOOLS_CATALOG,
  createAgentKey,
  listAgentKeys,
  revealAgentKey,
  revokeAgentKey,
  verifyConnection,
} from "./keys.js";
import {
  appendMessage,
  countConversations,
  createConversation,
  deleteConversation,
  getConversation,
  listConversations,
} from "./conversations.js";
import { handleOAuthOrMcpRequest } from "./mcp-http.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "..", "web", "dist");
const PORT = Number(process.env.PORT || 3000);

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });
  res.end(body);
}

function readJsonBody<T = Record<string, unknown>>(req: http.IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf-8").trim();
      if (!raw) return resolve({} as T);
      try {
        resolve(JSON.parse(raw) as T);
      } catch {
        reject(new Error("Invalid JSON request body"));
      }
    });
    req.on("error", reject);
  });
}

async function getFullGraphSnapshot() {
  const client = getDbClient();
  const [nodesRes, edgesRes, heRes, epRes] = await Promise.all([
    client.execute(`SELECT * FROM nodes ORDER BY importance DESC, updated_at DESC LIMIT 300`),
    client.execute(
      `SELECT e.*, s.name AS source_name, t.name AS target_name
       FROM edges e
       JOIN nodes s ON s.id = e.source_id
       JOIN nodes t ON t.id = e.target_id
       ORDER BY e.updated_at DESC
       LIMIT 600`
    ),
    client.execute(`SELECT * FROM hyperedges ORDER BY created_at DESC LIMIT 100`),
    client.execute(`SELECT id, source_agent, session_id, raw_text, hyperedge_id, created_at FROM episodes ORDER BY created_at DESC LIMIT 60`),
  ]);

  const memRes = await client.execute(
    `SELECT hm.hyperedge_id, hm.node_id, hm.role, n.name, n.type
     FROM hyperedge_members hm
     JOIN nodes n ON n.id = hm.node_id`
  );

  const membersByHe = new Map<string, Array<{ node_id: string; role: string; name: string; type: string }>>();
  for (const m of memRes.rows) {
    const heId = String(m.hyperedge_id);
    if (!membersByHe.has(heId)) membersByHe.set(heId, []);
    membersByHe.get(heId)!.push({
      node_id: String(m.node_id),
      role: String(m.role),
      name: String(m.name),
      type: String(m.type),
    });
  }

  return {
    nodes: nodesRes.rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      type: String(r.type),
      summary: String(r.summary ?? ""),
      properties: (() => {
        try {
          return JSON.parse(String(r.properties_json ?? "{}"));
        } catch {
          return {};
        }
      })(),
      source_agent: String(r.source_agent ?? "unknown"),
      importance: Number(r.importance ?? 0.7),
      decay_protected: Number(r.decay_protected ?? 0) === 1,
      access_count: Number(r.access_count ?? 0),
      created_at: Number(r.created_at),
      updated_at: Number(r.updated_at),
    })),
    edges: edgesRes.rows.map((r) => ({
      id: String(r.id),
      source_id: String(r.source_id),
      target_id: String(r.target_id),
      source_name: String(r.source_name),
      target_name: String(r.target_name),
      relation: String(r.relation),
      weight: Number(r.weight ?? 1.0),
      context: String(r.context ?? ""),
      source_agent: String(r.source_agent ?? "unknown"),
    })),
    hyperedges: heRes.rows.map((r) => ({
      id: String(r.id),
      label: String(r.label),
      summary: String(r.summary ?? ""),
      source_agent: String(r.source_agent ?? "unknown"),
      importance: Number(r.importance ?? 0.7),
      decay_protected: Number(r.decay_protected ?? 0) === 1,
      created_at: Number(r.created_at),
      members: membersByHe.get(String(r.id)) ?? [],
    })),
    episodes: epRes.rows.map((r) => ({
      id: String(r.id),
      source_agent: String(r.source_agent ?? "unknown"),
      session_id: String(r.session_id ?? ""),
      raw_text: String(r.raw_text ?? ""),
      hyperedge_id: r.hyperedge_id ? String(r.hyperedge_id) : null,
      created_at: Number(r.created_at),
    })),
  };
}

function serveStatic(reqPath: string, res: http.ServerResponse): void {
  const safePath = path.normalize(reqPath === "/" ? "/index.html" : reqPath).replace(/^(\.\.(\/|\\|$))+/, "");
  const filePath = path.join(PUBLIC_DIR, safePath);

  if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    const indexPath = path.join(PUBLIC_DIR, "index.html");
    if (fs.existsSync(indexPath)) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      fs.createReadStream(indexPath).pipe(res);
      return;
    }
    res.writeHead(404);
    res.end("Not Found");
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const method = req.method || "GET";
  const url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);
  const pathname = url.pathname;

  if (method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    });
    res.end();
    return;
  }

  try {
    if (await handleOAuthOrMcpRequest(req, res, url)) {
      return;
    }

    if (pathname === "/api/health" && method === "GET") {
      return sendJson(res, 200, { ok: true, service: "aimcp-web", db_configured: Boolean(process.env.TURSO_DATABASE_URL) });
    }

    if (pathname === "/api/stats" && method === "GET") {
      const [stats, conversations, keys] = await Promise.all([
        getStats(),
        countConversations(),
        listAgentKeys(),
      ]);
      return sendJson(res, 200, { ...stats, conversations, active_keys: keys.length });
    }

    if (pathname === "/api/conversations" && method === "GET") {
      const q = url.searchParams.get("q") || undefined;
      return sendJson(res, 200, { conversations: await listConversations(q) });
    }

    if (pathname === "/api/conversations" && method === "POST") {
      const body = await readJsonBody<{
        title?: string;
        source_agent?: string;
        summary?: string;
        initial_messages?: Array<{ role: string; content: string }>;
      }>(req);
      if (!body.title?.trim()) {
        return sendJson(res, 400, { error: "Field 'title' is required." });
      }
      return sendJson(res, 200, await createConversation({ ...body, title: body.title }));
    }

    if (pathname.startsWith("/api/conversations/") && pathname.endsWith("/messages") && method === "POST") {
      const id = decodeURIComponent(pathname.slice("/api/conversations/".length, -"/messages".length));
      const body = await readJsonBody<{ role?: string; content?: string }>(req);
      if (!body.content?.trim()) {
        return sendJson(res, 400, { error: "Field 'content' is required." });
      }
      return sendJson(res, 200, await appendMessage(id, body.role || "user", body.content));
    }

    if (pathname.startsWith("/api/conversations/") && method === "GET") {
      const id = decodeURIComponent(pathname.slice("/api/conversations/".length));
      const convo = await getConversation(id);
      return convo ? sendJson(res, 200, convo) : sendJson(res, 404, { error: "Conversation not found" });
    }

    if (pathname.startsWith("/api/conversations/") && method === "DELETE") {
      const id = decodeURIComponent(pathname.slice("/api/conversations/".length));
      return sendJson(res, 200, await deleteConversation(id));
    }

    if (pathname === "/api/tools" && method === "GET") {
      return sendJson(res, 200, { tools: MCP_TOOLS_CATALOG });
    }

    if (pathname === "/api/keys" && method === "GET") {
      return sendJson(res, 200, { keys: await listAgentKeys() });
    }

    if (pathname === "/api/keys" && method === "POST") {
      const body = await readJsonBody<{
        agent_name?: string;
        vault?: string;
        can_read?: boolean;
        can_write?: boolean;
      }>(req);
      if (!body.agent_name || !body.agent_name.trim()) {
        return sendJson(res, 400, { error: "Field 'agent_name' is required." });
      }
      return sendJson(
        res,
        200,
        await createAgentKey({
          agent_name: body.agent_name,
          vault: body.vault,
          can_read: body.can_read,
          can_write: body.can_write,
        })
      );
    }

    if (pathname.startsWith("/api/keys/") && pathname.endsWith("/reveal") && method === "POST") {
      const id = decodeURIComponent(pathname.slice("/api/keys/".length, -"/reveal".length));
      const revealed = await revealAgentKey(id);
      return revealed ? sendJson(res, 200, revealed) : sendJson(res, 404, { error: "Key not found" });
    }

    if (pathname.startsWith("/api/keys/") && method === "DELETE") {
      const id = decodeURIComponent(pathname.slice("/api/keys/".length));
      return sendJson(res, 200, await revokeAgentKey(id));
    }

    if (pathname === "/api/test-connection" && method === "POST") {
      const body = await readJsonBody<{ api_key?: string }>(req);
      return sendJson(res, 200, await verifyConnection(body.api_key));
    }

    if (pathname === "/api/graph" && method === "GET") {
      return sendJson(res, 200, await getFullGraphSnapshot());
    }

    if (pathname === "/api/ontology" && method === "GET") {
      return sendJson(res, 200, await getOntology());
    }

    if (pathname === "/api/ontology" && method === "POST") {
      const body = await readJsonBody<{
        types?: Array<{ name: string; parent_type?: string | null; description?: string }>;
        relations?: Array<{ name: string; inverse_name?: string | null; description?: string; domain_type?: string | null; range_type?: string | null }>;
      }>(req);
      return sendJson(res, 200, await defineOntology(body));
    }

    if (pathname === "/api/remember" && method === "POST") {
      const body = await readJsonBody(req);
      if (!body.text || typeof body.text !== "string") {
        return sendJson(res, 400, { error: "Field 'text' is required." });
      }
      return sendJson(res, 200, await remember(body as unknown as Parameters<typeof remember>[0]));
    }

    if (pathname === "/api/recall" && method === "POST") {
      const body = await readJsonBody(req);
      if (!body.query || typeof body.query !== "string") {
        return sendJson(res, 400, { error: "Field 'query' is required." });
      }
      return sendJson(res, 200, await recall(body as unknown as Parameters<typeof recall>[0]));
    }

    if (pathname === "/api/link" && method === "POST") {
      const body = await readJsonBody(req);
      if (!body.source || !body.target || !body.relation) {
        return sendJson(res, 400, { error: "Fields 'source', 'target', and 'relation' are required." });
      }
      return sendJson(res, 200, await linkNodes(body as unknown as Parameters<typeof linkNodes>[0]));
    }

    if (pathname.startsWith("/api/node/") && method === "GET") {
      const id = decodeURIComponent(pathname.slice("/api/node/".length));
      const detail = await getNodeDetails({ id });
      return detail ? sendJson(res, 200, detail) : sendJson(res, 404, { error: "Node not found" });
    }

    if (pathname.startsWith("/api/node/") && method === "DELETE") {
      const id = decodeURIComponent(pathname.slice("/api/node/".length));
      return sendJson(res, 200, await deleteNode(id));
    }

    if (pathname.startsWith("/api/")) {
      return sendJson(res, 404, { error: "API route not found" });
    }

    serveStatic(pathname, res);
  } catch (err) {
    console.error(`[AIMCP Web Error] ${method} ${pathname}:`, err);
    sendJson(res, 500, { error: err instanceof Error ? err.message : "Internal server error" });
  }
});

const HOST = process.env.HOST || "0.0.0.0";

async function start() {
  await initializeSchema();
  server.listen(PORT, HOST, () => {
    console.log(`AIMCP Memory Graph Dashboard running at http://${HOST}:${PORT}`);
  });
}

start().catch((err) => {
  console.error("Failed to start AIMCP web server:", err);
  process.exit(1);
});
