export interface Stats {
  nodes: number;
  edges: number;
  hyperedges: number;
  episodes: number;
  conversations: number;
  active_keys: number;
  nodes_by_type: Array<{ type: string; count: number }>;
  episodes_by_agent: Array<{ source_agent: string; count: number }>;
}

export interface MemoryNode {
  id: string;
  name: string;
  type: string;
  summary: string;
  properties: Record<string, unknown>;
  source_agent: string;
  importance: number;
  decay_protected: boolean;
  access_count: number;
  created_at: number;
  updated_at: number;
  hop?: number;
  score?: number;
}

export interface MemoryEdge {
  id: string;
  source_id: string;
  target_id: string;
  source_name: string;
  target_name: string;
  relation: string;
  weight: number;
  context: string;
  source_agent: string;
}

export interface Episode {
  id: string;
  source_agent: string;
  session_id: string;
  raw_text: string;
  hyperedge_id: string | null;
  created_at: number;
}

export interface GraphSnapshot {
  nodes: MemoryNode[];
  edges: MemoryEdge[];
  episodes: Episode[];
}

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
  role: "user" | "assistant" | "system" | "tool" | string;
  content: string;
  created_at: number;
}

export interface ConversationDetail extends ConversationSummary {
  messages: ConversationMessage[];
}

export interface AgentKey {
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

export interface ToolInfo {
  name: string;
  group: string;
  purpose: string;
}

export interface NodeDetail {
  node: MemoryNode;
  outgoing: Array<{ relation: string; target_id: string; target_name: string; target_type: string; weight: number; context: string }>;
  incoming: Array<{ relation: string; source_id: string; source_name: string; source_type: string; weight: number; context: string }>;
  hyperedges: Array<{ id: string; label: string; summary: string; source_agent: string; created_at: number }>;
}

export const TYPE_COLORS: Record<string, string> = {
  Project: "#4f46e5",
  Tool: "#0d9488",
  Person: "#d97706",
  Concept: "#7c3aed",
  Decision: "#db2777",
  Preference: "#ea580c",
  Fact: "#2563eb",
  Task: "#16a34a",
  Event: "#e11d48",
  File: "#64748b",
  Organization: "#0891b2",
  Entity: "#475569",
};

export function colorForType(type: string): string {
  return TYPE_COLORS[type] || "#4f46e5";
}

export function relativeTime(ts: number | null | undefined): string {
  if (!ts) return "never";
  const diff = Math.floor((Date.now() - Number(ts)) / 1000);
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export async function api<T>(url: string, opts: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    ...opts,
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}
