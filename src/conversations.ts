import crypto from "node:crypto";
import type { Client } from "@libsql/client";
import { getDbClient } from "./db.js";

export interface ConversationSummary {
  id: string;
  title: string;
  source_agent: string;
  summary: string;
  message_count: number;
  created_at: number;
  updated_at: number;
}

export interface ConversationMessage {
  id: string;
  conversation_id: string;
  role: string;
  content: string;
  created_at: number;
}

export async function listConversations(
  query?: string,
  client: Client = getDbClient()
): Promise<ConversationSummary[]> {
  const q = query?.trim().toLowerCase() || "";
  const sql = q
    ? `SELECT c.*, (SELECT COUNT(*) FROM conversation_messages m WHERE m.conversation_id = c.id) AS message_count
       FROM conversations c
       WHERE lower(c.title) LIKE ? OR lower(c.summary) LIKE ? OR lower(c.source_agent) LIKE ?
       ORDER BY c.updated_at DESC
       LIMIT 100`
    : `SELECT c.*, (SELECT COUNT(*) FROM conversation_messages m WHERE m.conversation_id = c.id) AS message_count
       FROM conversations c
       ORDER BY c.updated_at DESC
       LIMIT 100`;
  const args = q ? [`%${q}%`, `%${q}%`, `%${q}%`] : [];
  const res = await client.execute({ sql, args });
  return res.rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    source_agent: String(r.source_agent || "manual"),
    summary: String(r.summary || ""),
    message_count: Number(r.message_count ?? 0),
    created_at: Number(r.created_at),
    updated_at: Number(r.updated_at),
  }));
}

export async function createConversation(
  input: {
    title: string;
    source_agent?: string;
    summary?: string;
    initial_messages?: Array<{ role: string; content: string }>;
  },
  client: Client = getDbClient()
) {
  const id = crypto.randomUUID();
  const now = Date.now();
  const title = input.title.trim() || "Untitled conversation";
  const agent = (input.source_agent || "antigravity").trim();
  const summary = (input.summary || "").trim();

  await client.execute({
    sql: `INSERT INTO conversations (id, title, source_agent, summary, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)`,
    args: [id, title, agent, summary, now, now],
  });

  for (const msg of input.initial_messages || []) {
    if (!msg.content?.trim()) continue;
    await appendMessage(id, msg.role || "user", msg.content, client);
  }

  return getConversation(id, client);
}

export async function getConversation(id: string, client: Client = getDbClient()) {
  const cRes = await client.execute({
    sql: `SELECT * FROM conversations WHERE id = ? LIMIT 1`,
    args: [id.trim()],
  });
  if (cRes.rows.length === 0) return null;
  const r = cRes.rows[0];
  const mRes = await client.execute({
    sql: `SELECT * FROM conversation_messages WHERE conversation_id = ? ORDER BY created_at ASC`,
    args: [id.trim()],
  });
  const messages: ConversationMessage[] = mRes.rows.map((m) => ({
    id: String(m.id),
    conversation_id: String(m.conversation_id),
    role: String(m.role),
    content: String(m.content),
    created_at: Number(m.created_at),
  }));
  return {
    id: String(r.id),
    title: String(r.title),
    source_agent: String(r.source_agent || "manual"),
    summary: String(r.summary || ""),
    message_count: messages.length,
    created_at: Number(r.created_at),
    updated_at: Number(r.updated_at),
    messages,
  };
}

export async function appendMessage(
  conversationId: string,
  role: string,
  content: string,
  client: Client = getDbClient()
) {
  const id = crypto.randomUUID();
  const now = Date.now();
  const cleanRole = ["user", "assistant", "system", "tool"].includes(role) ? role : "user";
  await client.execute({
    sql: `INSERT INTO conversation_messages (id, conversation_id, role, content, created_at)
          VALUES (?, ?, ?, ?, ?)`,
    args: [id, conversationId.trim(), cleanRole, content.trim(), now],
  });
  await client.execute({
    sql: `UPDATE conversations SET updated_at = ? WHERE id = ?`,
    args: [now, conversationId.trim()],
  });
  return {
    id,
    conversation_id: conversationId.trim(),
    role: cleanRole,
    content: content.trim(),
    created_at: now,
  };
}

export async function deleteConversation(id: string, client: Client = getDbClient()) {
  const res = await client.execute({
    sql: `DELETE FROM conversations WHERE id = ?`,
    args: [id.trim()],
  });
  return { deleted: (res.rowsAffected ?? 0) > 0, id };
}

export async function countConversations(client: Client = getDbClient()): Promise<number> {
  const res = await client.execute(`SELECT COUNT(*) AS count FROM conversations`);
  return Number(res.rows[0].count);
}
