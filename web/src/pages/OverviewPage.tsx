import { ArrowRight, KeyRound, MessageSquare, Network, Plus, Sparkles } from "lucide-react";
import type { AgentKey, ConversationSummary, Episode, MemoryNode, Stats } from "../types";
import { colorForType, relativeTime } from "../types";

interface Props {
  stats: Stats | null;
  nodes: MemoryNode[];
  episodes: Episode[];
  conversations: ConversationSummary[];
  keys: AgentKey[];
  onNavigate: (page: "overview" | "conversations" | "graph" | "connect") => void;
  onOpenRemember: () => void;
  onOpenConversation: (id: string) => void;
}

export default function OverviewPage({
  stats,
  nodes,
  episodes,
  conversations,
  keys,
  onNavigate,
  onOpenRemember,
  onOpenConversation,
}: Props) {
  return (
    <div className="page-stack">
      <div className="card hero">
        <div>
          <div className="eyebrow">Personal Memory Hub</div>
          <h2>One connected memory for all your AI tools</h2>
          <p>Share context, decisions, and conversations across Gemini, Claude, Antigravity, and Cursor.</p>
        </div>
        <div className="row wrap">
          <button className="btn btn-secondary" onClick={() => onNavigate("connect")}>
            <KeyRound size={15} /> Connect Agent
          </button>
          <button className="btn btn-primary" onClick={onOpenRemember}>
            <Plus size={15} /> Add Memory
          </button>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-top">
            <span>Memories</span>
            <Sparkles size={16} />
          </div>
          <div className="kpi-value">{stats?.nodes ?? 0}</div>
          <div className="kpi-sub">{stats?.episodes ?? 0} saved entries</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <span>Conversations</span>
            <MessageSquare size={16} />
          </div>
          <div className="kpi-value">{stats?.conversations ?? conversations.length}</div>
          <div className="kpi-sub">saved threads</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <span>Graph Links</span>
            <Network size={16} />
          </div>
          <div className="kpi-value">{stats?.edges ?? 0}</div>
          <div className="kpi-sub">{stats?.hyperedges ?? 0} grouped contexts</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <span>Active Keys</span>
            <KeyRound size={16} />
          </div>
          <div className="kpi-value">{keys.length}</div>
          <div className="kpi-sub">connected agents</div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="row-between card-head">
            <div>
              <h3>Recent Memories</h3>
              <p>Latest items captured across your tools.</p>
            </div>
            <button className="btn btn-secondary btn-sm" onClick={() => onNavigate("graph")}>
              Open Graph <ArrowRight size={13} />
            </button>
          </div>
          {episodes.length === 0 ? (
            <div className="list-item">
              <div className="list-item-sub">No memories yet. Click <strong>Add Memory</strong> or connect an AI agent.</div>
            </div>
          ) : (
            <div className="list-stack">
              {episodes.slice(0, 5).map((ep) => (
                <div className="list-item" key={ep.id}>
                  <div className="row-between">
                    <span className="pill">{ep.source_agent}</span>
                    <span style={{ fontSize: 11, color: "var(--muted)" }}>{relativeTime(ep.created_at)}</span>
                  </div>
                  <div className="list-item-sub" style={{ color: "var(--text)" }}>{ep.raw_text}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card">
          <div className="row-between card-head">
            <div>
              <h3>Recent Conversations</h3>
              <p>Resume or review saved threads.</p>
            </div>
            <button className="btn btn-secondary btn-sm" onClick={() => onNavigate("conversations")}>
              View All <ArrowRight size={13} />
            </button>
          </div>
          {conversations.length === 0 ? (
            <div className="list-item">
              <div className="list-item-sub">No conversations logged yet.</div>
            </div>
          ) : (
            <div className="list-stack">
              {conversations.slice(0, 5).map((c) => (
                <div className="list-item clickable" key={c.id} onClick={() => onOpenConversation(c.id)}>
                  <div className="row-between">
                    <span className="list-item-title">{c.title}</span>
                    <span className="pill teal">{c.source_agent}</span>
                  </div>
                  <div className="list-item-sub">
                    {c.message_count} message{c.message_count === 1 ? "" : "s"} · {relativeTime(c.updated_at)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {nodes.length > 0 && (
        <div className="card">
          <div className="card-head">
            <h3>Memory Breakdown</h3>
            <p>Categories across your personal memory graph.</p>
          </div>
          <div className="chip-row">
            {(stats?.nodes_by_type || []).map((item) => (
              <span
                key={item.type}
                className="pill"
                style={{ background: `${colorForType(item.type)}1a`, color: colorForType(item.type) }}
              >
                {item.type}: {item.count}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
