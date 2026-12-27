#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { initializeSchema } from "./db.js";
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

const server = new McpServer({
  name: "aimcp-memory-graph",
  version: "1.0.0",
});

function formatResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

server.tool(
  "memory_remember",
  "Store persistent knowledge, decisions, preferences, facts, entities, and typed ontology relations in the shared Turso hypergraph memory used across Gemini, Claude, and other AI tools.",
  {
    text: z.string().describe("Concise memory text describing what should be remembered."),
    label: z.string().optional().describe("Optional short label for the hyperedge episode."),
    source_agent: z
      .string()
      .optional()
      .describe("Which AI tool is saving this memory, e.g. 'claude', 'gemini', 'antigravity', 'cursor'."),
    session_id: z.string().optional().describe("Optional session or conversation identifier."),
    importance: z.number().min(0).max(1).optional().describe("Reasoning weight from 0.0 to 1.0 (default 0.7)."),
    decay_protected: z
      .boolean()
      .optional()
      .describe("Set true for permanent rules, preferences, or core architectural decisions."),
    entities: z
      .array(
        z.object({
          name: z.string(),
          type: z.string().optional().describe("Ontology class (e.g. Project, Tool, Person, Decision, Preference, Concept, Fact, Task, Event, File, Organization)."),
          summary: z.string().optional(),
          properties: z.record(z.unknown()).optional(),
          importance: z.number().min(0).max(1).optional(),
          decay_protected: z.boolean().optional(),
        })
      )
      .optional()
      .describe("Entities participating in this memory."),
    relations: z
      .array(
        z.object({
          source: z.string(),
          source_type: z.string().optional(),
          target: z.string(),
          target_type: z.string().optional(),
          relation: z.string().describe("Ontology relation name, e.g. USES, PART_OF, DECIDED, PREFERS, DEPENDS_ON, CAUSED, WORKS_ON, SUPERSEDES, IMPLEMENTS."),
          weight: z.number().min(0.1).max(5).optional(),
          context: z.string().optional(),
        })
      )
      .optional()
      .describe("Directed ontology edges connecting entities."),
    metadata: z.record(z.unknown()).optional(),
  },
  async (args) => {
    const result = await remember(args);
    return formatResult(result);
  }
);

server.tool(
  "memory_recall",
  "Perform multi-hop associative recall across the shared ontology knowledge graph with temporal decay scoring. Returns ranked nodes, connecting edges, hyperedges, matching episodes, and latency.",
  {
    query: z.string().describe("Natural-language query or keywords to recall."),
    depth: z.number().int().min(1).max(5).optional().describe("Max graph traversal hops (default 2)."),
    top_k: z.number().int().min(1).max(50).optional().describe("Max nodes to return (default 10)."),
    types: z.array(z.string()).optional().describe("Optional filter by ontology entity types."),
    source_agent: z.string().optional().describe("Optional filter by source AI tool."),
    min_score: z.number().min(0).optional().describe("Minimum relevance+decay score (default 0.05)."),
  },
  async (args) => {
    const result = await recall(args);
    return formatResult(result);
  }
);

server.tool(
  "memory_link",
  "Create or strengthen a typed ontology relation between two entities in the knowledge graph.",
  {
    source: z.string(),
    source_type: z.string().optional(),
    target: z.string(),
    target_type: z.string().optional(),
    relation: z.string(),
    weight: z.number().min(0.1).max(5).optional(),
    context: z.string().optional(),
    source_agent: z.string().optional(),
  },
  async (args) => {
    const result = await linkNodes(args);
    return formatResult(result);
  }
);

server.tool(
  "memory_define_ontology",
  "Add or update custom ontology entity types and relation types.",
  {
    types: z
      .array(
        z.object({
          name: z.string(),
          parent_type: z.string().nullable().optional(),
          description: z.string().optional(),
        })
      )
      .optional(),
    relations: z
      .array(
        z.object({
          name: z.string(),
          inverse_name: z.string().nullable().optional(),
          description: z.string().optional(),
          domain_type: z.string().nullable().optional(),
          range_type: z.string().nullable().optional(),
        })
      )
      .optional(),
  },
  async (args) => {
    const result = await defineOntology(args);
    return formatResult(result);
  }
);

server.tool(
  "memory_get_ontology",
  "List all ontology entity classes and relation types currently defined in the knowledge graph.",
  {},
  async () => {
    const result = await getOntology();
    return formatResult(result);
  }
);

server.tool(
  "memory_search",
  "Search knowledge graph nodes by keyword and/or ontology type.",
  {
    query: z.string().optional(),
    type: z.string().optional(),
    limit: z.number().int().min(1).max(100).optional(),
  },
  async (args) => {
    const result = await searchNodes(args);
    return formatResult(result);
  }
);

server.tool(
  "memory_get_node",
  "Inspect a single entity node along with its incoming edges, outgoing edges, and hyperedges.",
  {
    id: z.string().optional(),
    name: z.string().optional(),
    type: z.string().optional(),
  },
  async (args) => {
    const result = await getNodeDetails(args);
    return formatResult(result ?? { error: "Node not found" });
  }
);

server.tool(
  "memory_delete_node",
  "Delete a node by ID (cascades its edges and hyperedge memberships).",
  {
    id: z.string(),
  },
  async (args) => {
    const result = await deleteNode(args.id);
    return formatResult(result);
  }
);

server.tool(
  "memory_stats",
  "Get counts of nodes, edges, hyperedges, and episodes broken down by ontology type and source AI tool.",
  {},
  async () => {
    const result = await getStats();
    return formatResult(result);
  }
);

server.tool(
  "convo_start",
  "Start a new conversation thread in shared memory.",
  {
    title: z.string(),
    source_agent: z.string().optional(),
    summary: z.string().optional(),
  },
  async (args) => {
    const result = await createConversation(args);
    return formatResult(result);
  }
);

server.tool(
  "convo_log",
  "Append a message to an existing conversation thread.",
  {
    conversation_id: z.string(),
    role: z.enum(["user", "assistant", "system", "tool"]),
    content: z.string(),
  },
  async (args) => {
    const result = await appendMessage(args.conversation_id, args.role, args.content);
    return formatResult(result);
  }
);

server.tool(
  "convo_list",
  "List or search saved conversation threads.",
  {
    query: z.string().optional(),
  },
  async (args) => {
    const result = await listConversations(args.query);
    return formatResult({ conversations: result });
  }
);

server.tool(
  "convo_read",
  "Read the full message history of a conversation thread.",
  {
    conversation_id: z.string(),
  },
  async (args) => {
    const result = await getConversation(args.conversation_id);
    return formatResult(result ?? { error: "Conversation not found" });
  }
);

async function main() {
  // Ensure schema and default ontology exist before accepting tool calls
  await initializeSchema();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("AIMCP memory graph MCP server running on stdio");
}

main().catch((err) => {
  console.error("Fatal error starting AIMCP server:", err);
  process.exit(1);
});
