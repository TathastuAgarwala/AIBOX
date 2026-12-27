import { createClient, type Client } from "@libsql/client";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Always resolve .env relative to project root so MCP clients with any cwd still find it.
dotenv.config({ path: path.resolve(__dirname, "..", ".env") });

let cachedClient: Client | null = null;

export function getDbClient(): Client {
  if (cachedClient) return cachedClient;

  const url = process.env.TURSO_DATABASE_URL?.trim();
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim();

  if (!url) {
    throw new Error(
      "TURSO_DATABASE_URL is missing. Set it in .env or pass it via the MCP server env config."
    );
  }

  cachedClient = createClient({
    url,
    authToken: authToken || undefined,
  });

  return cachedClient;
}

export interface OntologyTypeSeed {
  name: string;
  parent_type: string | null;
  description: string;
}

export interface OntologyRelationSeed {
  name: string;
  inverse_name: string | null;
  description: string;
  domain_type: string | null;
  range_type: string | null;
}

export const DEFAULT_ONTOLOGY_TYPES: OntologyTypeSeed[] = [
  { name: "Entity", parent_type: null, description: "Root ontology class for all memory nodes." },
  { name: "Concept", parent_type: "Entity", description: "Abstract idea, architecture, pattern, or domain concept." },
  { name: "Person", parent_type: "Entity", description: "A human user, collaborator, or stakeholder." },
  { name: "Organization", parent_type: "Entity", description: "A company, team, or community." },
  { name: "Project", parent_type: "Entity", description: "A software project, product, or initiative." },
  { name: "Tool", parent_type: "Entity", description: "An AI model, library, framework, database, or service." },
  { name: "File", parent_type: "Entity", description: "A source file, document, schema, or artifact." },
  { name: "Fact", parent_type: "Entity", description: "A verified piece of knowledge or invariant." },
  { name: "Decision", parent_type: "Entity", description: "An architectural, technical, or product decision." },
  { name: "Preference", parent_type: "Entity", description: "A user or team preference, coding style, or constraint." },
  { name: "Task", parent_type: "Entity", description: "An action item, milestone, or open TODO." },
  { name: "Event", parent_type: "Entity", description: "A notable event, meeting, release, or debugging incident." },
];

export const DEFAULT_ONTOLOGY_RELATIONS: OntologyRelationSeed[] = [
  { name: "RELATED_TO", inverse_name: "RELATED_TO", description: "General associative link between two entities.", domain_type: null, range_type: null },
  { name: "USES", inverse_name: "USED_BY", description: "Subject uses or depends on object.", domain_type: null, range_type: "Tool" },
  { name: "PART_OF", inverse_name: "CONTAINS", description: "Subject is a component or member of object.", domain_type: null, range_type: null },
  { name: "DECIDED", inverse_name: "DECIDED_BY", description: "Subject made or recorded a decision.", domain_type: null, range_type: "Decision" },
  { name: "PREFERS", inverse_name: "PREFERRED_BY", description: "User or project prefers a tool, pattern, or rule.", domain_type: null, range_type: null },
  { name: "DEPENDS_ON", inverse_name: "REQUIRED_BY", description: "Subject depends on object to function or proceed.", domain_type: null, range_type: null },
  { name: "CAUSED", inverse_name: "CAUSED_BY", description: "Causal relationship between events, facts, or decisions.", domain_type: null, range_type: null },
  { name: "WORKS_ON", inverse_name: "WORKED_ON_BY", description: "Person or AI agent works on a project or task.", domain_type: null, range_type: null },
  { name: "SUPERSEDES", inverse_name: "SUPERSEDED_BY", description: "Newer decision or fact replaces an older one.", domain_type: null, range_type: null },
  { name: "IMPLEMENTS", inverse_name: "IMPLEMENTED_BY", description: "Project, file, or tool implements a concept or decision.", domain_type: null, range_type: null },
  { name: "HAS_CONSTRAINT", inverse_name: "CONSTRAINS", description: "Subject must satisfy a constraint or rule.", domain_type: null, range_type: null },
  { name: "MENTIONED_WITH", inverse_name: "MENTIONED_WITH", description: "Co-occurred in the same memory episode.", domain_type: null, range_type: null },
];

export async function initializeSchema(client: Client = getDbClient()): Promise<void> {
  const statements = [
    `PRAGMA foreign_keys = ON`,
    `CREATE TABLE IF NOT EXISTS ontology_types (
      name TEXT PRIMARY KEY,
      parent_type TEXT REFERENCES ontology_types(name) ON DELETE SET NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS ontology_relations (
      name TEXT PRIMARY KEY,
      inverse_name TEXT,
      description TEXT NOT NULL DEFAULT '',
      domain_type TEXT,
      range_type TEXT,
      created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS nodes (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      normalized_name TEXT NOT NULL,
      type TEXT NOT NULL REFERENCES ontology_types(name),
      summary TEXT NOT NULL DEFAULT '',
      properties_json TEXT NOT NULL DEFAULT '{}',
      source_agent TEXT NOT NULL DEFAULT 'unknown',
      importance REAL NOT NULL DEFAULT 0.7,
      decay_protected INTEGER NOT NULL DEFAULT 0,
      access_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      last_accessed_at INTEGER NOT NULL,
      UNIQUE(normalized_name, type)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_nodes_type ON nodes(type)`,
    `CREATE INDEX IF NOT EXISTS idx_nodes_norm_name ON nodes(normalized_name)`,
    `CREATE INDEX IF NOT EXISTS idx_nodes_updated ON nodes(updated_at DESC)`,
    `CREATE TABLE IF NOT EXISTS edges (
      id TEXT PRIMARY KEY,
      source_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
      target_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
      relation TEXT NOT NULL REFERENCES ontology_relations(name),
      weight REAL NOT NULL DEFAULT 1.0,
      context TEXT NOT NULL DEFAULT '',
      source_agent TEXT NOT NULL DEFAULT 'unknown',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(source_id, target_id, relation)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_edges_source ON edges(source_id)`,
    `CREATE INDEX IF NOT EXISTS idx_edges_target ON edges(target_id)`,
    `CREATE INDEX IF NOT EXISTS idx_edges_relation ON edges(relation)`,
    `CREATE TABLE IF NOT EXISTS hyperedges (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      source_agent TEXT NOT NULL DEFAULT 'unknown',
      importance REAL NOT NULL DEFAULT 0.7,
      decay_protected INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS hyperedge_members (
      hyperedge_id TEXT NOT NULL REFERENCES hyperedges(id) ON DELETE CASCADE,
      node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member',
      PRIMARY KEY (hyperedge_id, node_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_hyperedge_members_node ON hyperedge_members(node_id)`,
    `CREATE TABLE IF NOT EXISTS episodes (
      id TEXT PRIMARY KEY,
      source_agent TEXT NOT NULL DEFAULT 'unknown',
      session_id TEXT NOT NULL DEFAULT '',
      raw_text TEXT NOT NULL,
      hyperedge_id TEXT REFERENCES hyperedges(id) ON DELETE SET NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_episodes_created ON episodes(created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_episodes_agent ON episodes(source_agent)`,
    `CREATE TABLE IF NOT EXISTS agent_keys (
      id TEXT PRIMARY KEY,
      agent_name TEXT NOT NULL,
      api_key TEXT NOT NULL UNIQUE,
      key_prefix TEXT NOT NULL,
      vault TEXT NOT NULL DEFAULT 'default',
      can_read INTEGER NOT NULL DEFAULT 1,
      can_write INTEGER NOT NULL DEFAULT 1,
      revoked INTEGER NOT NULL DEFAULT 0,
      last_used_at INTEGER,
      created_at INTEGER NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_agent_keys_active ON agent_keys(revoked, created_at DESC)`,
    `CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      source_agent TEXT NOT NULL DEFAULT 'antigravity',
      summary TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_conversations_updated ON conversations(updated_at DESC)`,
    `CREATE TABLE IF NOT EXISTS conversation_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_conv_messages_conv ON conversation_messages(conversation_id, created_at ASC)`,
  ];

  for (const sql of statements) {
    await client.execute(sql);
  }

  const now = Date.now();

  for (const t of DEFAULT_ONTOLOGY_TYPES) {
    await client.execute({
      sql: `INSERT OR IGNORE INTO ontology_types (name, parent_type, description, created_at) VALUES (?, ?, ?, ?)`,
      args: [t.name, t.parent_type, t.description, now],
    });
  }

  for (const r of DEFAULT_ONTOLOGY_RELATIONS) {
    await client.execute({
      sql: `INSERT OR IGNORE INTO ontology_relations (name, inverse_name, description, domain_type, range_type, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      args: [r.name, r.inverse_name, r.description, r.domain_type, r.range_type, now],
    });
  }
}
