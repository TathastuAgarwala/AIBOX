import { initializeSchema } from "./db.js";
import { getOntology, getStats } from "./graph.js";

async function main() {
  console.log("Initializing Turso ontology knowledge graph schema...");
  await initializeSchema();
  const [ontology, stats] = await Promise.all([getOntology(), getStats()]);
  console.log(
    `Schema ready. Ontology types: ${ontology.types.length}, relations: ${ontology.relations.length}.`
  );
  console.log("Current stats:", JSON.stringify(stats, null, 2));
}

main().catch((err) => {
  console.error("Failed to initialize database:", err);
  process.exit(1);
});
