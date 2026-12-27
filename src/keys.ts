import crypto from "node:crypto";
import type { Client } from "@libsql/client";
import { getDbClient } from "./db.js";

export interface AgentKeyRecord {
  id: string;
  agent_name: string;
  key_preview: string;
  vault: string;
  can_read: boolean;
  can_write: boolean;
  revoked: boolean;
  last_used_at: number | null;
  created_at: number;
}

function maskKey(key: string): string {
  if (key.length <= 12) return key;
  return `${key.slice(0, 10)}••••••${key.slice(-4)}`;
}

export async function listAgentKeys(client: Client = getDbClient()): Promise<AgentKeyRecord[]> {
  const res = await client.execute(
    `SELECT id, agent_name, api_key, key_prefix, vault, can_read, can_write, revoked, last_used_at, created_at
     FROM agent_keys
     WHERE revoked = 0
     ORDER BY created_at DESC`
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    agent_name: String(r.agent_name),
    key_preview: maskKey(String(r.api_key)),
    vault: String(r.vault || "default"),
    can_read: Number(r.can_read) === 1,
    can_write: Number(r.can_write) === 1,
    revoked: Number(r.revoked) === 1,
    last_used_at: r.last_used_at ? Number(r.last_used_at) : null,
    created_at: Number(r.created_at),
  }));
}

export async function createAgentKey(
  input: {
    agent_name: string;
    vault?: string;
    can_read?: boolean;
    can_write?: boolean;
  },
  client: Client = getDbClient()
) {
  const id = crypto.randomUUID();
  const agentName = input.agent_name.trim() || "agent";
  const secret = crypto.randomBytes(18).toString("base64url");
  const apiKey = `amk_${secret}`;
  const keyPrefix = apiKey.slice(0, 10);
  const vault = (input.vault || "default").trim();
  const canRead = input.can_read !== false ? 1 : 0;
  const canWrite = input.can_write !== false ? 1 : 0;
  const now = Date.now();

  await client.execute({
    sql: `INSERT INTO agent_keys (id, agent_name, api_key, key_prefix, vault, can_read, can_write, revoked, last_used_at, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, ?)`,
    args: [id, agentName, apiKey, keyPrefix, vault, canRead, canWrite, now],
  });

  return {
    id,
    agent_name: agentName,
    api_key: apiKey,
    key_preview: maskKey(apiKey),
    vault,
    can_read: canRead === 1,
    can_write: canWrite === 1,
    created_at: now,
  };
}

export async function revealAgentKey(id: string, client: Client = getDbClient()) {
  const res = await client.execute({
    sql: `SELECT id, agent_name, api_key, vault FROM agent_keys WHERE id = ? AND revoked = 0 LIMIT 1`,
    args: [id.trim()],
  });
  if (res.rows.length === 0) return null;
  const r = res.rows[0];
  return {
    id: String(r.id),
    agent_name: String(r.agent_name),
    api_key: String(r.api_key),
    vault: String(r.vault || "default"),
  };
}

export async function revokeAgentKey(id: string, client: Client = getDbClient()) {
  const res = await client.execute({
    sql: `UPDATE agent_keys SET revoked = 1 WHERE id = ?`,
    args: [id.trim()],
  });
  return { revoked: (res.rowsAffected ?? 0) > 0, id };
}

export async function verifyConnection(apiKey?: string, client: Client = getDbClient()) {
  const start = performance.now();
  await client.execute(`SELECT 1 AS ok`);
  const dbLatencyMs = Number((performance.now() - start).toFixed(2));

  let keyStatus: "none" | "valid" | "invalid" = "none";
  let agentName: string | null = null;
  if (apiKey?.trim()) {
    const res = await client.execute({
      sql: `SELECT id, agent_name FROM agent_keys WHERE api_key = ? AND revoked = 0 LIMIT 1`,
      args: [apiKey.trim()],
    });
    if (res.rows.length > 0) {
      keyStatus = "valid";
      agentName = String(res.rows[0].agent_name);
      await client.execute({
        sql: `UPDATE agent_keys SET last_used_at = ? WHERE id = ?`,
        args: [Date.now(), String(res.rows[0].id)],
      });
    } else {
      keyStatus = "invalid";
    }
  }

  return {
    ok: true,
    db_latency_ms: dbLatencyMs,
    key_status: keyStatus,
    agent_name: agentName,
    mcp_tools_count: MCP_TOOLS_CATALOG.length,
    checked_at: Date.now(),
  };
}

export const MCP_TOOLS_CATALOG = [
  { name: "memory_remember", group: "Memory", purpose: "Save facts, decisions, preferences, entities, and connected links." },
  { name: "memory_recall", group: "Memory", purpose: "Multi-hop associative recall across linked memories with latency reporting." },
  { name: "memory_search", group: "Memory", purpose: "Search saved memories by keyword or category." },
  { name: "memory_get_node", group: "Graph", purpose: "Inspect one memory item with all incoming and outgoing links." },
  { name: "memory_link", group: "Graph", purpose: "Create or strengthen a directed link between two items." },
  { name: "memory_delete_node", group: "Graph", purpose: "Remove a memory item and its attached links." },
  { name: "convo_start", group: "Conversations", purpose: "Start a new conversation thread tagged with the active AI agent." },
  { name: "convo_log", group: "Conversations", purpose: "Append a message to an existing conversation thread." },
  { name: "convo_list", group: "Conversations", purpose: "List or search saved conversation threads." },
  { name: "convo_read", group: "Conversations", purpose: "Read the full message history of a conversation thread." },
  { name: "memory_get_ontology", group: "Schema", purpose: "List all available memory types and relationship labels." },
  { name: "memory_define_ontology", group: "Schema", purpose: "Add or update custom memory types and relationship labels." },
  { name: "memory_stats", group: "System", purpose: "Summarize total memories, links, episodes, and active agents." },
];
