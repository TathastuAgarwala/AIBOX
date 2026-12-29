import crypto from "node:crypto";
import type { Client } from "@libsql/client";
import { getDbClient } from "./db.js";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DECAY_HALF_LIFE_DAYS = 45;

export interface EntityInput {
  name: string;
  type?: string;
  summary?: string;
  properties?: Record<string, unknown>;
  importance?: number;
  decay_protected?: boolean;
}

export interface RelationInput {
  source: string;
  source_type?: string;
  target: string;
  target_type?: string;
  relation: string;
  weight?: number;
  context?: string;
}

export interface RememberInput {
  text: string;
  label?: string;
  source_agent?: string;
  session_id?: string;
  importance?: number;
  decay_protected?: boolean;
  entities?: EntityInput[];
  relations?: RelationInput[];
  metadata?: Record<string, unknown>;
}

export interface RecallInput {
  query: string;
  depth?: number;
  top_k?: number;
  types?: string[];
  source_agent?: string;
  min_score?: number;
}

export interface GraphNode {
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
  last_accessed_at: number;
}

export interface GraphEdge {
  id: string;
  source_id: string;
  target_id: string;
  source_name?: string;
  target_name?: string;
  relation: string;
  weight: number;
  context: string;
  source_agent: string;
  created_at: number;
  updated_at: number;
}

export interface HyperedgeRecord {
  id: string;
  label: string;
  summary: string;
  source_agent: string;
  importance: number;
  decay_protected: boolean;
  created_at: number;
  members: Array<{ node_id: string; name: string; type: string; role: string }>;
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

function normalizeRelation(rel: string): string {
  return rel
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "") || "RELATED_TO";
}

function clamp01(val: number | undefined, fallback: number): number {
  if (typeof val !== "number" || Number.isNaN(val)) return fallback;
  return Math.max(0, Math.min(1, val));
}

function parseJsonObject(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "string" || !raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function mapNodeRow(row: Record<string, unknown>): GraphNode {
  return {
    id: String(row.id),
    name: String(row.name),
    type: String(row.type),
    summary: String(row.summary ?? ""),
    properties: parseJsonObject(row.properties_json),
    source_agent: String(row.source_agent ?? "unknown"),
    importance: Number(row.importance ?? 0.7),
    decay_protected: Number(row.decay_protected ?? 0) === 1,
    access_count: Number(row.access_count ?? 0),
    created_at: Number(row.created_at),
    updated_at: Number(row.updated_at),
    last_accessed_at: Number(row.last_accessed_at),
  };
}

function computeDecayFactor(node: GraphNode, now: number): number {
  if (node.decay_protected) return 1.0;
  const ageDays = Math.max(0, (now - node.last_accessed_at) / MS_PER_DAY);
  // Exponential decay with a floor so old memories aren't completely invisible
  const decayed = Math.pow(0.5, ageDays / DECAY_HALF_LIFE_DAYS);
  return Math.max(0.15, decayed);
}

function tokenizeQuery(query: string): string[] {
  const stopWords = new Set([
    "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
    "have", "has", "had", "what", "when", "where", "which", "who", "how", "why",
    "about", "into", "your", "our", "their", "did", "does", "can", "will", "should",
  ]);
  return Array.from(
    new Set(
      query
        .toLowerCase()
        .replace(/[^a-z0-9_\s-]/g, " ")
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2 && !stopWords.has(t))
    )
  ).slice(0, 10);
}

async function ensureOntologyType(client: Client, rawType: string): Promise<string> {
  const typeName = rawType.trim() || "Concept";
  const existing = await client.execute({
    sql: `SELECT name FROM ontology_types WHERE lower(name) = lower(?) LIMIT 1`,
    args: [typeName],
  });
  if (existing.rows.length > 0) {
    return String(existing.rows[0].name);
  }
  const canonical = typeName.charAt(0).toUpperCase() + typeName.slice(1);
  await client.execute({
    sql: `INSERT OR IGNORE INTO ontology_types (name, parent_type, description, created_at) VALUES (?, 'Entity', ?, ?)`,
    args: [canonical, `Auto-registered ontology type: ${canonical}`, Date.now()],
  });
  return canonical;
}

async function ensureOntologyRelation(client: Client, rawRelation: string): Promise<string> {
  const rel = normalizeRelation(rawRelation);
  const existing = await client.execute({
    sql: `SELECT name FROM ontology_relations WHERE name = ? LIMIT 1`,
    args: [rel],
  });
  if (existing.rows.length > 0) {
    return String(existing.rows[0].name);
  }
  await client.execute({
    sql: `INSERT OR IGNORE INTO ontology_relations (name, inverse_name, description, domain_type, range_type, created_at) VALUES (?, NULL, ?, NULL, NULL, ?)`,
    args: [rel, `Auto-registered relation: ${rel}`, Date.now()],
  });
  return rel;
}

async function upsertNode(
  client: Client,
  input: EntityInput,
  sourceAgent: string,
  defaultImportance: number,
  defaultProtected: boolean
): Promise<GraphNode> {
  const now = Date.now();
  const type = await ensureOntologyType(client, input.type || "Concept");
  const name = input.name.trim();
  const normalized = normalizeName(name);
  const importance = clamp01(input.importance, defaultImportance);
  const decayProtected = input.decay_protected ?? defaultProtected;

  const existing = await client.execute({
    sql: `SELECT * FROM nodes WHERE normalized_name = ? AND type = ? LIMIT 1`,
    args: [normalized, type],
  });

  if (existing.rows.length > 0) {
    const current = mapNodeRow(existing.rows[0] as unknown as Record<string, unknown>);
    const mergedProps = { ...current.properties, ...(input.properties || {}) };
    const nextSummary = input.summary?.trim()
      ? input.summary.trim()
      : current.summary;
    const nextImportance = Math.max(current.importance, importance);
    const nextProtected = current.decay_protected || decayProtected ? 1 : 0;

    await client.execute({
      sql: `UPDATE nodes
            SET summary = ?, properties_json = ?, importance = ?, decay_protected = ?,
                updated_at = ?, last_accessed_at = ?, access_count = access_count + 1
            WHERE id = ?`,
      args: [
        nextSummary,
        JSON.stringify(mergedProps),
        nextImportance,
        nextProtected,
        now,
        now,
        current.id,
      ],
    });

    return {
      ...current,
      summary: nextSummary,
      properties: mergedProps,
      importance: nextImportance,
      decay_protected: nextProtected === 1,
      updated_at: now,
      last_accessed_at: now,
      access_count: current.access_count + 1,
    };
  }

  const id = crypto.randomUUID();
  const props = input.properties || {};
  const summary = input.summary?.trim() || "";

  await client.execute({
    sql: `INSERT INTO nodes (
            id, name, normalized_name, type, summary, properties_json,
            source_agent, importance, decay_protected, access_count,
            created_at, updated_at, last_accessed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    args: [
      id,
      name,
      normalized,
      type,
      summary,
      JSON.stringify(props),
      sourceAgent,
      importance,
      decayProtected ? 1 : 0,
      now,
      now,
      now,
    ],
  });

  return {
    id,
    name,
    type,
    summary,
    properties: props,
    source_agent: sourceAgent,
    importance,
    decay_protected: decayProtected,
    access_count: 0,
    created_at: now,
    updated_at: now,
    last_accessed_at: now,
  };
}

async function upsertEdge(
  client: Client,
  sourceId: string,
  targetId: string,
  rawRelation: string,
  weight: number,
  context: string,
  sourceAgent: string
): Promise<GraphEdge> {
  const now = Date.now();
  const relation = await ensureOntologyRelation(client, rawRelation);
  const clampedWeight = Math.max(0.1, Math.min(5.0, weight || 1.0));

  const existing = await client.execute({
    sql: `SELECT * FROM edges WHERE source_id = ? AND target_id = ? AND relation = ? LIMIT 1`,
    args: [sourceId, targetId, relation],
  });

  if (existing.rows.length > 0) {
    const row = existing.rows[0] as unknown as Record<string, unknown>;
    const id = String(row.id);
    const nextWeight = Math.max(Number(row.weight ?? 1.0), clampedWeight);
    const nextContext = context.trim() || String(row.context ?? "");
    await client.execute({
      sql: `UPDATE edges SET weight = ?, context = ?, updated_at = ? WHERE id = ?`,
      args: [nextWeight, nextContext, now, id],
    });
    return {
      id,
      source_id: sourceId,
      target_id: targetId,
      relation,
      weight: nextWeight,
      context: nextContext,
      source_agent: String(row.source_agent ?? sourceAgent),
      created_at: Number(row.created_at),
      updated_at: now,
    };
  }

  const id = crypto.randomUUID();
  await client.execute({
    sql: `INSERT INTO edges (id, source_id, target_id, relation, weight, context, source_agent, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [id, sourceId, targetId, relation, clampedWeight, context.trim(), sourceAgent, now, now],
  });

  return {
    id,
    source_id: sourceId,
    target_id: targetId,
    relation,
    weight: clampedWeight,
    context: context.trim(),
    source_agent: sourceAgent,
    created_at: now,
    updated_at: now,
  };
}

export async function remember(input: RememberInput, client: Client = getDbClient()) {
  const started = performance.now();
  const now = Date.now();
  const sourceAgent = (input.source_agent || process.env.DEFAULT_AGENT_NAME || "unknown").trim();
  const importance = clamp01(input.importance, 0.7);
  const decayProtected = Boolean(input.decay_protected);

  const nodeMap = new Map<string, GraphNode>();
  const createdNodes: GraphNode[] = [];

  for (const entity of input.entities || []) {
    if (!entity.name?.trim()) continue;
    const node = await upsertNode(client, entity, sourceAgent, importance, decayProtected);
    nodeMap.set(normalizeName(node.name), node);
    createdNodes.push(node);
  }

  // If a memory was saved without explicit entities or relations, create a node from its label/text
  // so it always shows up in the Graph Explorer.
  if (createdNodes.length === 0 && (input.relations || []).length === 0 && input.text.trim()) {
    const cleanText = input.text.trim();
    const autoName = input.label?.trim() || (cleanText.length > 40 ? `${cleanText.slice(0, 38).trim()}…` : cleanText);
    const autoNode = await upsertNode(
      client,
      { name: autoName, type: "Fact", summary: cleanText },
      sourceAgent,
      importance,
      decayProtected
    );
    nodeMap.set(normalizeName(autoNode.name), autoNode);
    createdNodes.push(autoNode);
  }

  async function findExistingNodeByName(name: string): Promise<GraphNode | null> {
    const res = await client.execute({
      sql: `SELECT * FROM nodes WHERE normalized_name = ? ORDER BY importance DESC, updated_at DESC LIMIT 1`,
      args: [normalizeName(name)],
    });
    if (res.rows.length === 0) return null;
    return mapNodeRow(res.rows[0] as unknown as Record<string, unknown>);
  }

  const createdEdges: GraphEdge[] = [];
  for (const rel of input.relations || []) {
    if (!rel.source?.trim() || !rel.target?.trim() || !rel.relation?.trim()) continue;

    let srcNode = nodeMap.get(normalizeName(rel.source));
    if (!srcNode && !rel.source_type?.trim()) {
      srcNode = (await findExistingNodeByName(rel.source)) ?? undefined;
      if (srcNode) nodeMap.set(normalizeName(srcNode.name), srcNode);
    }
    if (!srcNode) {
      srcNode = await upsertNode(
        client,
        { name: rel.source, type: rel.source_type || "Concept" },
        sourceAgent,
        importance,
        decayProtected
      );
      nodeMap.set(normalizeName(srcNode.name), srcNode);
      createdNodes.push(srcNode);
    }

    let dstNode = nodeMap.get(normalizeName(rel.target));
    if (!dstNode && !rel.target_type?.trim()) {
      dstNode = (await findExistingNodeByName(rel.target)) ?? undefined;
      if (dstNode) nodeMap.set(normalizeName(dstNode.name), dstNode);
    }
    if (!dstNode) {
      dstNode = await upsertNode(
        client,
        { name: rel.target, type: rel.target_type || "Concept" },
        sourceAgent,
        importance,
        decayProtected
      );
      nodeMap.set(normalizeName(dstNode.name), dstNode);
      createdNodes.push(dstNode);
    }

    const edge = await upsertEdge(
      client,
      srcNode.id,
      dstNode.id,
      rel.relation,
      rel.weight ?? 1.0,
      rel.context || "",
      sourceAgent
    );
    createdEdges.push({ ...edge, source_name: srcNode.name, target_name: dstNode.name });
  }

  // Create a hyperedge linking all participating entities into one shared context
  let hyperedgeId: string | null = null;
  const uniqueNodes = Array.from(new Map(createdNodes.map((n) => [n.id, n])).values());
  if (uniqueNodes.length >= 2) {
    hyperedgeId = crypto.randomUUID();
    const label = input.label?.trim() || input.text.slice(0, 80);
    await client.execute({
      sql: `INSERT INTO hyperedges (id, label, summary, source_agent, importance, decay_protected, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [hyperedgeId, label, input.text, sourceAgent, importance, decayProtected ? 1 : 0, now],
    });
    for (const node of uniqueNodes) {
      await client.execute({
        sql: `INSERT OR IGNORE INTO hyperedge_members (hyperedge_id, node_id, role) VALUES (?, ?, ?)`,
        args: [hyperedgeId, node.id, node.type.toLowerCase()],
      });
    }
  }

  const episodeId = crypto.randomUUID();
  await client.execute({
    sql: `INSERT INTO episodes (id, source_agent, session_id, raw_text, hyperedge_id, metadata_json, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
    args: [
      episodeId,
      sourceAgent,
      input.session_id || "",
      input.text,
      hyperedgeId,
      JSON.stringify(input.metadata || {}),
      now,
    ],
  });

  const latencyMs = Number((performance.now() - started).toFixed(2));
  return {
    episode_id: episodeId,
    hyperedge_id: hyperedgeId,
    source_agent: sourceAgent,
    nodes_saved: uniqueNodes.length,
    edges_saved: createdEdges.length,
    nodes: uniqueNodes,
    edges: createdEdges,
    latency_ms: latencyMs,
  };
}

export async function linkNodes(
  input: RelationInput & { source_agent?: string },
  client: Client = getDbClient()
) {
  const sourceAgent = (input.source_agent || process.env.DEFAULT_AGENT_NAME || "unknown").trim();
  const srcNode = await upsertNode(
    client,
    { name: input.source, type: input.source_type || "Concept" },
    sourceAgent,
    0.7,
    false
  );
  const dstNode = await upsertNode(
    client,
    { name: input.target, type: input.target_type || "Concept" },
    sourceAgent,
    0.7,
    false
  );
  const edge = await upsertEdge(
    client,
    srcNode.id,
    dstNode.id,
    input.relation,
    input.weight ?? 1.0,
    input.context || "",
    sourceAgent
  );
  return {
    edge: { ...edge, source_name: srcNode.name, target_name: dstNode.name },
    source: srcNode,
    target: dstNode,
  };
}

export async function recall(input: RecallInput, client: Client = getDbClient()) {
  const started = performance.now();
  const now = Date.now();
  const maxDepth = Math.max(1, Math.min(5, input.depth ?? 2));
  const topK = Math.max(1, Math.min(50, input.top_k ?? 10));
  const minScore = input.min_score ?? 0.05;
  const tokens = tokenizeQuery(input.query);

  // 1. Fetch candidate seed nodes matching tokens or full query
  const whereClauses: string[] = [];
  const args: (string | number)[] = [];

  if (tokens.length > 0) {
    const tokenSql = tokens
      .map(
        () =>
          `(lower(name) LIKE ? OR lower(summary) LIKE ? OR lower(properties_json) LIKE ?)`
      )
      .join(" OR ");
    whereClauses.push(`(${tokenSql})`);
    for (const t of tokens) {
      const like = `%${t}%`;
      args.push(like, like, like);
    }
  } else {
    const like = `%${input.query.trim().toLowerCase()}%`;
    whereClauses.push(`(lower(name) LIKE ? OR lower(summary) LIKE ?)`);
    args.push(like, like);
  }

  if (input.types && input.types.length > 0) {
    const placeholders = input.types.map(() => `lower(?)`).join(", ");
    whereClauses.push(`lower(type) IN (${placeholders})`);
    args.push(...input.types);
  }

  if (input.source_agent?.trim()) {
    whereClauses.push(`lower(source_agent) = lower(?)`);
    args.push(input.source_agent.trim());
  }

  const seedRes = await client.execute({
    sql: `SELECT * FROM nodes WHERE ${whereClauses.join(" AND ")} ORDER BY importance DESC, updated_at DESC LIMIT 25`,
    args,
  });

  const nodesById = new Map<string, GraphNode>();
  const scoreById = new Map<string, number>();
  const hopById = new Map<string, number>();

  for (const row of seedRes.rows) {
    const node = mapNodeRow(row as unknown as Record<string, unknown>);
    const haystack = `${node.name} ${node.summary} ${JSON.stringify(node.properties)}`.toLowerCase();
    let matchHits = 0;
    for (const t of tokens) {
      if (node.name.toLowerCase().includes(t)) matchHits += 2;
      else if (haystack.includes(t)) matchHits += 1;
    }
    const baseRelevance = tokens.length > 0 ? matchHits / (tokens.length * 1.5) : 0.6;
    const decay = computeDecayFactor(node, now);
    const seedScore = Math.min(1.5, baseRelevance) * (0.5 + 0.5 * node.importance) * decay;
    nodesById.set(node.id, node);
    scoreById.set(node.id, seedScore);
    hopById.set(node.id, 0);
  }

  // 2. Multi-hop associative BFS traversal
  const collectedEdges = new Map<string, GraphEdge>();
  let frontier = Array.from(nodesById.keys());

  for (let depth = 1; depth <= maxDepth && frontier.length > 0; depth++) {
    const placeholders = frontier.map(() => `?`).join(", ");
    const edgeRes = await client.execute({
      sql: `SELECT e.*, s.name AS source_name, t.name AS target_name
            FROM edges e
            JOIN nodes s ON s.id = e.source_id
            JOIN nodes t ON t.id = e.target_id
            WHERE e.source_id IN (${placeholders}) OR e.target_id IN (${placeholders})`,
      args: [...frontier, ...frontier],
    });

    const neighborIds = new Set<string>();
    const edgeList: GraphEdge[] = [];

    for (const row of edgeRes.rows) {
      const edge: GraphEdge = {
        id: String(row.id),
        source_id: String(row.source_id),
        target_id: String(row.target_id),
        source_name: String(row.source_name),
        target_name: String(row.target_name),
        relation: String(row.relation),
        weight: Number(row.weight ?? 1.0),
        context: String(row.context ?? ""),
        source_agent: String(row.source_agent ?? "unknown"),
        created_at: Number(row.created_at),
        updated_at: Number(row.updated_at),
      };
      collectedEdges.set(edge.id, edge);
      edgeList.push(edge);
      if (!nodesById.has(edge.source_id)) neighborIds.add(edge.source_id);
      if (!nodesById.has(edge.target_id)) neighborIds.add(edge.target_id);
    }

    if (neighborIds.size > 0) {
      const nIds = Array.from(neighborIds);
      const nPlaceholders = nIds.map(() => `?`).join(", ");
      const nRes = await client.execute({
        sql: `SELECT * FROM nodes WHERE id IN (${nPlaceholders})`,
        args: nIds,
      });
      for (const row of nRes.rows) {
        const node = mapNodeRow(row as unknown as Record<string, unknown>);
        nodesById.set(node.id, node);
        hopById.set(node.id, depth);
      }
    }

    const nextFrontier: string[] = [];
    for (const edge of edgeList) {
      const fromId = frontier.includes(edge.source_id) ? edge.source_id : edge.target_id;
      const toId = fromId === edge.source_id ? edge.target_id : edge.source_id;
      const toNode = nodesById.get(toId);
      if (!toNode) continue;

      const parentScore = scoreById.get(fromId) ?? 0;
      const decay = computeDecayFactor(toNode, now);
      const hopPenalty = Math.pow(0.68, depth);
      const propagated = parentScore * hopPenalty * Math.min(1.2, edge.weight) * (0.5 + 0.5 * toNode.importance) * decay;

      const prevScore = scoreById.get(toId);
      if (prevScore === undefined || propagated > prevScore) {
        scoreById.set(toId, propagated);
      }
      if (prevScore === undefined) {
        nextFrontier.push(toId);
      }
    }

    frontier = nextFrontier.slice(0, 40);
  }

  // 3. Rank nodes and filter edges/hyperedges
  const rankedNodes = Array.from(nodesById.values())
    .map((node) => ({
      ...node,
      score: Number((scoreById.get(node.id) ?? 0).toFixed(4)),
      hop: hopById.get(node.id) ?? 0,
    }))
    .filter((n) => n.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  const keptIds = new Set(rankedNodes.map((n) => n.id));
  const rankedEdges = Array.from(collectedEdges.values()).filter(
    (e) => keptIds.has(e.source_id) && keptIds.has(e.target_id)
  );

  // 4. Fetch relevant hyperedges and recent episodes
  let hyperedges: HyperedgeRecord[] = [];
  let episodes: Array<{ id: string; source_agent: string; raw_text: string; created_at: number }> = [];

  if (keptIds.size > 0) {
    const idList = Array.from(keptIds);
    const idPlaceholders = idList.map(() => `?`).join(", ");
    const heRes = await client.execute({
      sql: `SELECT DISTINCT h.*
            FROM hyperedges h
            JOIN hyperedge_members hm ON hm.hyperedge_id = h.id
            WHERE hm.node_id IN (${idPlaceholders})
            ORDER BY h.created_at DESC
            LIMIT 10`,
      args: idList,
    });

    for (const row of heRes.rows) {
      const heId = String(row.id);
      const memRes = await client.execute({
        sql: `SELECT hm.node_id, hm.role, n.name, n.type
              FROM hyperedge_members hm
              JOIN nodes n ON n.id = hm.node_id
              WHERE hm.hyperedge_id = ?`,
        args: [heId],
      });
      hyperedges.push({
        id: heId,
        label: String(row.label),
        summary: String(row.summary),
        source_agent: String(row.source_agent),
        importance: Number(row.importance),
        decay_protected: Number(row.decay_protected) === 1,
        created_at: Number(row.created_at),
        members: memRes.rows.map((m) => ({
          node_id: String(m.node_id),
          name: String(m.name),
          type: String(m.type),
          role: String(m.role),
        })),
      });
    }

    // Update access timestamps for returned nodes (reinforces active memory)
    await client.execute({
      sql: `UPDATE nodes SET last_accessed_at = ?, access_count = access_count + 1 WHERE id IN (${idPlaceholders})`,
      args: [now, ...idList],
    });
  }

  // Also search episodes directly in case a memory has no matching nodes yet
  if (tokens.length > 0) {
    const epSql = tokens.map(() => `lower(raw_text) LIKE ?`).join(" OR ");
    const epRes = await client.execute({
      sql: `SELECT id, source_agent, raw_text, created_at FROM episodes
            WHERE (${epSql})
            ORDER BY created_at DESC LIMIT 8`,
      args: tokens.map((t) => `%${t}%`),
    });
    episodes = epRes.rows.map((r) => ({
      id: String(r.id),
      source_agent: String(r.source_agent),
      raw_text: String(r.raw_text),
      created_at: Number(r.created_at),
    }));
  }

  const latencyMs = Number((performance.now() - started).toFixed(2));
  return {
    query: input.query,
    depth: maxDepth,
    latency_ms: latencyMs,
    nodes: rankedNodes,
    edges: rankedEdges,
    hyperedges,
    episodes,
  };
}

export async function defineOntology(
  input: {
    types?: Array<{ name: string; parent_type?: string | null; description?: string }>;
    relations?: Array<{
      name: string;
      inverse_name?: string | null;
      description?: string;
      domain_type?: string | null;
      range_type?: string | null;
    }>;
  },
  client: Client = getDbClient()
) {
  const now = Date.now();
  const addedTypes: string[] = [];
  const addedRelations: string[] = [];

  for (const t of input.types || []) {
    if (!t.name?.trim()) continue;
    const name = t.name.trim();
    await client.execute({
      sql: `INSERT OR REPLACE INTO ontology_types (name, parent_type, description, created_at)
            VALUES (?, ?, ?, ?)`,
      args: [name, t.parent_type ?? "Entity", t.description ?? "", now],
    });
    addedTypes.push(name);
  }

  for (const r of input.relations || []) {
    if (!r.name?.trim()) continue;
    const name = normalizeRelation(r.name);
    await client.execute({
      sql: `INSERT OR REPLACE INTO ontology_relations (name, inverse_name, description, domain_type, range_type, created_at)
            VALUES (?, ?, ?, ?, ?, ?)`,
      args: [name, r.inverse_name ?? null, r.description ?? "", r.domain_type ?? null, r.range_type ?? null, now],
    });
    addedRelations.push(name);
  }

  return { added_types: addedTypes, added_relations: addedRelations };
}

export async function getOntology(client: Client = getDbClient()) {
  const typesRes = await client.execute(`SELECT name, parent_type, description FROM ontology_types ORDER BY name`);
  const relRes = await client.execute(
    `SELECT name, inverse_name, description, domain_type, range_type FROM ontology_relations ORDER BY name`
  );
  return {
    types: typesRes.rows.map((r) => ({
      name: String(r.name),
      parent_type: r.parent_type ? String(r.parent_type) : null,
      description: String(r.description),
    })),
    relations: relRes.rows.map((r) => ({
      name: String(r.name),
      inverse_name: r.inverse_name ? String(r.inverse_name) : null,
      description: String(r.description),
      domain_type: r.domain_type ? String(r.domain_type) : null,
      range_type: r.range_type ? String(r.range_type) : null,
    })),
  };
}

export async function searchNodes(
  input: { query?: string; type?: string; limit?: number },
  client: Client = getDbClient()
) {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (input.query?.trim()) {
    const like = `%${input.query.trim().toLowerCase()}%`;
    where.push(`(lower(name) LIKE ? OR lower(summary) LIKE ? OR lower(properties_json) LIKE ?)`);
    args.push(like, like, like);
  }
  if (input.type?.trim()) {
    where.push(`lower(type) = lower(?)`);
    args.push(input.type.trim());
  }
  const limit = Math.max(1, Math.min(100, input.limit ?? 25));
  args.push(limit);

  const sql = `SELECT * FROM nodes ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
               ORDER BY importance DESC, updated_at DESC LIMIT ?`;
  const res = await client.execute({ sql, args });
  return res.rows.map((r) => mapNodeRow(r as unknown as Record<string, unknown>));
}

export async function getNodeDetails(
  input: { id?: string; name?: string; type?: string },
  client: Client = getDbClient()
) {
  let nodeRow: Record<string, unknown> | undefined;
  if (input.id?.trim()) {
    const res = await client.execute({
      sql: `SELECT * FROM nodes WHERE id = ? LIMIT 1`,
      args: [input.id.trim()],
    });
    nodeRow = res.rows[0] as unknown as Record<string, unknown> | undefined;
  } else if (input.name?.trim()) {
    const sql = input.type?.trim()
      ? `SELECT * FROM nodes WHERE normalized_name = ? AND lower(type) = lower(?) LIMIT 1`
      : `SELECT * FROM nodes WHERE normalized_name = ? ORDER BY importance DESC LIMIT 1`;
    const args = input.type?.trim()
      ? [normalizeName(input.name), input.type.trim()]
      : [normalizeName(input.name)];
    const res = await client.execute({ sql, args });
    nodeRow = res.rows[0] as unknown as Record<string, unknown> | undefined;
  }

  if (!nodeRow) return null;
  const node = mapNodeRow(nodeRow);

  const outRes = await client.execute({
    sql: `SELECT e.*, n.name AS target_name, n.type AS target_type
          FROM edges e JOIN nodes n ON n.id = e.target_id
          WHERE e.source_id = ?`,
    args: [node.id],
  });
  const inRes = await client.execute({
    sql: `SELECT e.*, n.name AS source_name, n.type AS source_type
          FROM edges e JOIN nodes n ON n.id = e.source_id
          WHERE e.target_id = ?`,
    args: [node.id],
  });
  const heRes = await client.execute({
    sql: `SELECT h.* FROM hyperedges h
          JOIN hyperedge_members hm ON hm.hyperedge_id = h.id
          WHERE hm.node_id = ?
          ORDER BY h.created_at DESC LIMIT 10`,
    args: [node.id],
  });

  return {
    node,
    outgoing: outRes.rows.map((r) => ({
      relation: String(r.relation),
      target_id: String(r.target_id),
      target_name: String(r.target_name),
      target_type: String(r.target_type),
      weight: Number(r.weight),
      context: String(r.context ?? ""),
    })),
    incoming: inRes.rows.map((r) => ({
      relation: String(r.relation),
      source_id: String(r.source_id),
      source_name: String(r.source_name),
      source_type: String(r.source_type),
      weight: Number(r.weight),
      context: String(r.context ?? ""),
    })),
    hyperedges: heRes.rows.map((r) => ({
      id: String(r.id),
      label: String(r.label),
      summary: String(r.summary),
      source_agent: String(r.source_agent),
      created_at: Number(r.created_at),
    })),
  };
}

export async function deleteNode(id: string, client: Client = getDbClient()) {
  const res = await client.execute({
    sql: `DELETE FROM nodes WHERE id = ?`,
    args: [id.trim()],
  });
  return { deleted: (res.rowsAffected ?? 0) > 0, id };
}

export async function getStats(client: Client = getDbClient()) {
  const [nodes, edges, hyperedges, episodes, byType, byAgent] = await Promise.all([
    client.execute(`SELECT COUNT(*) AS count FROM nodes`),
    client.execute(`SELECT COUNT(*) AS count FROM edges`),
    client.execute(`SELECT COUNT(*) AS count FROM hyperedges`),
    client.execute(`SELECT COUNT(*) AS count FROM episodes`),
    client.execute(`SELECT type, COUNT(*) AS count FROM nodes GROUP BY type ORDER BY count DESC`),
    client.execute(`SELECT source_agent, COUNT(*) AS count FROM episodes GROUP BY source_agent ORDER BY count DESC`),
  ]);

  return {
    nodes: Number(nodes.rows[0].count),
    edges: Number(edges.rows[0].count),
    hyperedges: Number(hyperedges.rows[0].count),
    episodes: Number(episodes.rows[0].count),
    nodes_by_type: byType.rows.map((r) => ({ type: String(r.type), count: Number(r.count) })),
    episodes_by_agent: byAgent.rows.map((r) => ({ source_agent: String(r.source_agent), count: Number(r.count) })),
  };
}
