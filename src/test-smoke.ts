import { getDbClient, initializeSchema } from "./db.js";
import { deleteNode, getStats, recall, remember } from "./graph.js";

async function main() {
  const client = getDbClient();
  await initializeSchema(client);

  console.log("1) Remembering sample cross-agent memory from Claude...");
  const saved1 = await remember(
    {
      text: "AIMCP uses Turso libSQL as the persistent ontology knowledge graph backend shared by Claude and Gemini.",
      label: "AIMCP Database Decision",
      source_agent: "claude",
      importance: 0.95,
      decay_protected: true,
      entities: [
        { name: "__SMOKE_AIMCP__", type: "Project", summary: "Unified AI memory MCP server" },
        { name: "__SMOKE_Turso__", type: "Tool", summary: "Edge-hosted libSQL database" },
        { name: "__SMOKE_Ontology__", type: "Concept", summary: "Typed knowledge graph schema" },
      ],
      relations: [
        { source: "__SMOKE_AIMCP__", target: "__SMOKE_Turso__", relation: "USES", context: "Primary database" },
        { source: "__SMOKE_AIMCP__", target: "__SMOKE_Ontology__", relation: "IMPLEMENTS", context: "Memory model" },
      ],
    },
    client
  );
  console.log(`   Saved episode ${saved1.episode_id} in ${saved1.latency_ms}ms`);

  console.log("2) Remembering second linked memory from Gemini...");
  const saved2 = await remember(
    {
      text: "Tathastu prefers zero-decay protection on core architectural decisions in __SMOKE_AIMCP__.",
      label: "Decay Protection Preference",
      source_agent: "gemini",
      importance: 0.9,
      decay_protected: true,
      entities: [
        { name: "__SMOKE_Tathastu__", type: "Person", summary: "Project owner" },
        { name: "__SMOKE_ZeroDecay__", type: "Preference", summary: "Protect critical decisions from temporal decay" },
      ],
      relations: [
        { source: "__SMOKE_Tathastu__", target: "__SMOKE_AIMCP__", relation: "WORKS_ON" },
        { source: "__SMOKE_Tathastu__", target: "__SMOKE_ZeroDecay__", relation: "PREFERS" },
      ],
    },
    client
  );
  console.log(`   Saved episode ${saved2.episode_id} in ${saved2.latency_ms}ms`);

  console.log("3) Multi-hop recall starting from __SMOKE_ZeroDecay__ (depth=3)...");
  const recalled = await recall(
    { query: "__SMOKE_ZeroDecay__", depth: 3, top_k: 10 },
    client
  );
  console.log(`   Recall returned ${recalled.nodes.length} nodes, ${recalled.edges.length} edges, ${recalled.hyperedges.length} hyperedges in ${recalled.latency_ms}ms`);
  console.log("   Nodes:", recalled.nodes.map((n) => `${n.name} (${n.type}, hop=${n.hop}, score=${n.score})`));

  console.log("4) Cleaning up smoke test records...");
  for (const n of [...saved1.nodes, ...saved2.nodes]) {
    await deleteNode(n.id, client);
  }
  await client.execute({ sql: `DELETE FROM episodes WHERE id IN (?, ?)`, args: [saved1.episode_id, saved2.episode_id] });
  if (saved1.hyperedge_id) {
    await client.execute({ sql: `DELETE FROM hyperedges WHERE id = ?`, args: [saved1.hyperedge_id] });
  }
  if (saved2.hyperedge_id) {
    await client.execute({ sql: `DELETE FROM hyperedges WHERE id = ?`, args: [saved2.hyperedge_id] });
  }

  const stats = await getStats(client);
  console.log("5) Done! Clean DB stats:", JSON.stringify(stats));
}

main().catch((err) => {
  console.error("Smoke test failed:", err);
  process.exit(1);
});
