# AIMCP — Unified Ontology Knowledge Graph Memory MCP Server

An MCP (Model Context Protocol) server that gives **Gemini**, **Claude**, **Antigravity**, **Cursor**, and any other MCP-compatible AI tool a **single shared persistent memory**, modeled as an **ontology knowledge graph + hypergraph** backed by **Turso (libSQL)**.

Inspired by persistent cognitive memory ideas:
- **Cross-agent continuity** (`source_agent`: `claude`, `gemini`, `antigravity`, `cursor`, etc.)
- **Typed Ontology Knowledge Graph** (`ontology_types` & `ontology_relations`, dynamically extensible)
- **Hypergraph Episodes** (links 2+ participating entities into one shared memory episode)
- **Multi-hop Associative Recall** (BFS traversal across typed edges up to depth 5)
- **Temporal Decay Protection** (`decay_protected: true` keeps critical rules/decisions permanently weighted)

---

## 1. Setup

```powershell
npm.cmd install
npm.cmd run build
npm.cmd run init-db
```

Database credentials live in `.env` (git-ignored):

```env
TURSO_DATABASE_URL=libsql://your-db-name.turso.io
TURSO_AUTH_TOKEN=your-turso-auth-token
DEFAULT_AGENT_NAME=unknown
```

> **Security:** Never commit `.env` to git or share your Turso `rw` token publicly. If a token is ever exposed, rotate it in the Turso dashboard.

---

## 2. Run Web Dashboard

Launch the interactive ontology knowledge graph website at `http://localhost:3000`:

```powershell
npm.cmd run web
```

Features:
- Interactive force-directed knowledge graph (drag, pan, zoom, filter by type, click nodes to inspect or delete)
- Multi-hop associative recall tester with hop distance, score, and latency
- Add memories, entities, typed ontology relations, and quick links
- Ontology schema browser and extender
- Episodes log across Claude, Gemini, Cursor, and manual entries
- One-click copyable MCP configuration snippets

---

## 3. Run Smoke Test

Verifies live Turso read/write, multi-hop recall across Claude & Gemini memories, and cleans up its temporary records:

```powershell
npm.cmd run smoke
```

---

## 3. Connect Your AI Tools

Replace the path if you move this folder. Passing `DEFAULT_AGENT_NAME` tags which AI tool wrote each memory.

### Claude Desktop (`%APPDATA%\Claude\claude_desktop_config.json`)
```json
{
  "mcpServers": {
    "aimcp-memory": {
      "command": "node",
      "args": ["C:/Users/Tathastu/Documents/AIMCP/dist/index.js"],
      "env": {
        "DEFAULT_AGENT_NAME": "claude"
      }
    }
  }
}
```

### Claude Code
```powershell
claude mcp add aimcp-memory -e DEFAULT_AGENT_NAME=claude -- node C:/Users/Tathastu/Documents/AIMCP/dist/index.js
```

### Gemini CLI (`%USERPROFILE%\.gemini\settings.json`)
```json
{
  "mcpServers": {
    "aimcp-memory": {
      "command": "node",
      "args": ["C:/Users/Tathastu/Documents/AIMCP/dist/index.js"],
      "env": {
        "DEFAULT_AGENT_NAME": "gemini"
      }
    }
  }
}
```

### Cursor / Windsurf / Other MCP Clients
```json
{
  "mcpServers": {
    "aimcp-memory": {
      "command": "node",
      "args": ["C:/Users/Tathastu/Documents/AIMCP/dist/index.js"],
      "env": {
        "DEFAULT_AGENT_NAME": "cursor"
      }
    }
  }
}
```

---

## 4. Available MCP Tools

| Tool | Purpose |
| :--- | :--- |
| `memory_remember` | Store facts, decisions, preferences, entities, typed ontology edges, and a hyperedge episode. |
| `memory_recall` | Multi-hop associative recall with temporal decay scoring, returning nodes, edges, hyperedges, episodes, and latency. |
| `memory_link` | Create or strengthen a directed ontology relation between two entities. |
| `memory_define_ontology` | Add or update custom entity classes and relation types. |
| `memory_get_ontology` | List all ontology entity classes and relation types. |
| `memory_search` | Search nodes by keyword and/or ontology type. |
| `memory_get_node` | Inspect a single node with incoming/outgoing edges and hyperedges. |
| `memory_delete_node` | Delete a node (cascades edges and hyperedge memberships). |
| `memory_stats` | Counts of nodes, edges, hyperedges, and episodes by type and source AI tool. |

---

## 5. Default Ontology

**Entity Types:** `Entity` (root), `Concept`, `Person`, `Organization`, `Project`, `Tool`, `File`, `Fact`, `Decision`, `Preference`, `Task`, `Event`.

**Relations:** `RELATED_TO`, `USES`, `PART_OF`, `DECIDED`, `PREFERS`, `DEPENDS_ON`, `CAUSED`, `WORKS_ON`, `SUPERSEDES`, `IMPLEMENTS`, `HAS_CONSTRAINT`, `MENTIONED_WITH`.

You can extend either list anytime via `memory_define_ontology` (or automatically when saving new types/relations with `memory_remember`).
