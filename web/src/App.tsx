import React, { useCallback, useEffect, useState } from "react";
import {
  KeyRound,
  LayoutDashboard,
  MessageSquare,
  Moon,
  Network,
  Plus,
  RefreshCw,
  Search,
  Sun,
  X,
} from "lucide-react";
import OverviewPage from "./pages/OverviewPage";
import ConversationsPage from "./pages/ConversationsPage";
import GraphPage from "./pages/GraphPage";
import ConnectPage from "./pages/ConnectPage";
import type { AgentKey, ConversationSummary, GraphSnapshot, Stats, ToolInfo } from "./types";
import { api } from "./types";

type Page = "overview" | "conversations" | "graph" | "connect";

const TITLES: Record<Page, string> = {
  overview: "Overview",
  conversations: "Conversations",
  graph: "Graph",
  connect: "Connect & Keys",
};

export default function App() {
  const [page, setPage] = useState<Page>("overview");
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    (localStorage.getItem("aimcp_theme") as "light" | "dark") || "light"
  );
  const [connected, setConnected] = useState<"loading" | "ok" | "err">("loading");
  const [stats, setStats] = useState<Stats | null>(null);
  const [graph, setGraph] = useState<GraphSnapshot>({ nodes: [], edges: [], episodes: [] });
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [selectedConvoId, setSelectedConvoId] = useState<string | null>(null);
  const [keys, setKeys] = useState<AgentKey[]>([]);
  const [tools, setTools] = useState<ToolInfo[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightedIds, setHighlightedIds] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<string | null>(null);
  const [showRemember, setShowRemember] = useState(false);

  // Remember modal fields
  const [memText, setMemText] = useState("");
  const [memName, setMemName] = useState("");
  const [memType, setMemType] = useState("Fact");
  const [memAgent, setMemAgent] = useState("manual");
  const [memProtected, setMemProtected] = useState(true);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2400);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("aimcp_theme", theme);
  }, [theme]);

  const loadAll = useCallback(async () => {
    try {
      const [s, g, c, k, t] = await Promise.all([
        api<Stats>("/api/stats"),
        api<GraphSnapshot>("/api/graph"),
        api<{ conversations: ConversationSummary[] }>("/api/conversations"),
        api<{ keys: AgentKey[] }>("/api/keys"),
        api<{ tools: ToolInfo[] }>("/api/tools"),
      ]);
      setStats(s);
      setGraph(g);
      setConversations(c.conversations || []);
      setKeys(k.keys || []);
      setTools(t.tools || []);
      setConnected("ok");
    } catch {
      setConnected("err");
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function handleGlobalSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) {
      setHighlightedIds(new Set());
      return;
    }
    try {
      const res = await api<{ nodes: Array<{ id: string }>; latency_ms: number }>("/api/recall", {
        method: "POST",
        body: JSON.stringify({ query: q, depth: 2, top_k: 12 }),
      });
      setHighlightedIds(new Set(res.nodes.map((n) => n.id)));
      setPage("graph");
      notify(`Highlighted ${res.nodes.length} related items (${res.latency_ms} ms)`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Search failed");
    }
  }

  async function handleSaveMemory(e: React.FormEvent) {
    e.preventDefault();
    if (!memText.trim()) return;
    try {
      await api("/api/remember", {
        method: "POST",
        body: JSON.stringify({
          text: memText.trim(),
          source_agent: memAgent,
          importance: memProtected ? 0.92 : 0.7,
          decay_protected: memProtected,
          entities: memName.trim()
            ? [{ name: memName.trim(), type: memType, summary: memText.trim() }]
            : [],
        }),
      });
      setMemText("");
      setMemName("");
      setShowRemember(false);
      await loadAll();
      notify("Memory saved");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to save memory");
    }
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <Network size={19} />
          </div>
          <div>
            <div className="brand-name">AIMCP</div>
            <div className="brand-sub">Personal Memory</div>
          </div>
        </div>

        <nav className="nav">
          <div className="nav-section">Workspace</div>
          <button className={`nav-item ${page === "overview" ? "active" : ""}`} onClick={() => setPage("overview")}>
            <span className="nav-item-left"><LayoutDashboard size={16} /> Overview</span>
          </button>
          <button className={`nav-item ${page === "conversations" ? "active" : ""}`} onClick={() => setPage("conversations")}>
            <span className="nav-item-left"><MessageSquare size={16} /> Conversations</span>
            <span className="count-pill">{conversations.length}</span>
          </button>
          <button className={`nav-item ${page === "graph" ? "active" : ""}`} onClick={() => setPage("graph")}>
            <span className="nav-item-left"><Network size={16} /> Graph</span>
            <span className="count-pill">{graph.nodes.length}</span>
          </button>
          <button className={`nav-item ${page === "connect" ? "active" : ""}`} onClick={() => setPage("connect")}>
            <span className="nav-item-left"><KeyRound size={16} /> Connect &amp; Keys</span>
            <span className="count-pill">{keys.length}</span>
          </button>
        </nav>

        <div className="sidebar-footer">
          <div className="status-row">
            <span className={`status-dot ${connected === "ok" ? "ok" : connected === "err" ? "err" : ""}`} />
            <span>{connected === "ok" ? "Synced" : connected === "err" ? "Offline" : "Connecting…"}</span>
          </div>
          <button className="btn btn-secondary btn-sm w-full" onClick={async () => { await loadAll(); notify("Synced"); }}>
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="topbar-title">
            <h1>{TITLES[page]}</h1>
            <div className="topbar-meta">
              {stats ? `${stats.nodes} memories · ${stats.conversations} conversations · ${stats.edges} links` : "Loading…"}
            </div>
          </div>

          <form className="search-wrap" onSubmit={handleGlobalSearch}>
            <Search size={15} className="search-icon" />
            <input
              className="input search-input"
              placeholder="Search your memory… (Enter)"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </form>

          <div className="topbar-actions">
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
              title="Toggle theme"
            >
              {theme === "light" ? <Moon size={14} /> : <Sun size={14} />}
            </button>
            <button className="btn btn-primary btn-sm" onClick={() => setShowRemember(true)}>
              <Plus size={14} /> Remember
            </button>
          </div>
        </header>

        <div className={`content ${page === "graph" ? "graph-mode" : ""}`}>
          {page === "overview" && (
            <OverviewPage
              stats={stats}
              nodes={graph.nodes}
              episodes={graph.episodes}
              conversations={conversations}
              keys={keys}
              onNavigate={setPage}
              onOpenRemember={() => setShowRemember(true)}
              onOpenConversation={(id) => {
                setSelectedConvoId(id);
                setPage("conversations");
              }}
            />
          )}
          {page === "conversations" && (
            <ConversationsPage
              conversations={conversations}
              selectedId={selectedConvoId}
              onSelect={setSelectedConvoId}
              onChanged={loadAll}
              notify={notify}
            />
          )}
          {page === "graph" && (
            <GraphPage
              nodes={graph.nodes}
              edges={graph.edges}
              highlightedIds={highlightedIds}
              theme={theme}
              onOpenRemember={() => setShowRemember(true)}
              onChanged={loadAll}
              notify={notify}
            />
          )}
          {page === "connect" && (
            <ConnectPage keys={keys} tools={tools} onChanged={loadAll} notify={notify} />
          )}
        </div>
      </main>

      {showRemember && (
        <div className="modal-backdrop" onClick={() => setShowRemember(false)}>
          <form className="modal" onSubmit={handleSaveMemory} onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <h3>Add Memory</h3>
              <button type="button" className="btn-icon" onClick={() => setShowRemember(false)}>
                <X size={18} />
              </button>
            </div>
            <label className="field">
              <span>What should be remembered? *</span>
              <textarea
                className="input"
                rows={3}
                placeholder="e.g. Prefer clean TypeScript interfaces and short functions."
                value={memText}
                onChange={(e) => setMemText(e.target.value)}
                required
                autoFocus
              />
            </label>
            <div className="row wrap">
              <label className="field flex-1">
                <span>Title / Entity (optional)</span>
                <input className="input" placeholder="e.g. TypeScript Style" value={memName} onChange={(e) => setMemName(e.target.value)} />
              </label>
              <label className="field" style={{ width: 140 }}>
                <span>Category</span>
                <select className="input" value={memType} onChange={(e) => setMemType(e.target.value)}>
                  <option value="Fact">Fact</option>
                  <option value="Decision">Decision</option>
                  <option value="Preference">Preference</option>
                  <option value="Project">Project</option>
                  <option value="Tool">Tool</option>
                  <option value="Concept">Concept</option>
                  <option value="Task">Task</option>
                </select>
              </label>
            </div>
            <div className="row-between">
              <label className="row" style={{ fontSize: 13 }}>
                <input type="checkbox" checked={memProtected} onChange={(e) => setMemProtected(e.target.checked)} />
                Keep pinned (never fade)
              </label>
              <select className="input" value={memAgent} onChange={(e) => setMemAgent(e.target.value)}>
                <option value="manual">manual</option>
                <option value="antigravity">antigravity</option>
                <option value="claude">claude</option>
                <option value="gemini">gemini</option>
                <option value="cursor">cursor</option>
              </select>
            </div>
            <div className="row" style={{ justifyContent: "flex-end", marginTop: 4 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setShowRemember(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary">Save Memory</button>
            </div>
          </form>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
