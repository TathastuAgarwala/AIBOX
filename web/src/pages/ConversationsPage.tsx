import React, { useEffect, useState } from "react";
import { Plus, Send, Trash2 } from "lucide-react";
import type { ConversationDetail, ConversationSummary } from "../types";
import { api, relativeTime } from "../types";

interface Props {
  conversations: ConversationSummary[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onChanged: () => Promise<void>;
  notify: (msg: string) => void;
}

export default function ConversationsPage({ conversations, selectedId, onSelect, onChanged, notify }: Props) {
  const [search, setSearch] = useState("");
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const [newAgent, setNewAgent] = useState("antigravity");
  const [creating, setCreating] = useState(false);
  const [msgText, setMsgText] = useState("");
  const [msgRole, setMsgRole] = useState("user");

  const filtered = conversations.filter((c) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return c.title.toLowerCase().includes(q) || c.source_agent.toLowerCase().includes(q);
  });

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    api<ConversationDetail>(`/api/conversations/${encodeURIComponent(selectedId)}`)
      .then(setDetail)
      .catch(() => setDetail(null));
  }, [selectedId]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!newTitle.trim()) return;
    try {
      const created = await api<ConversationDetail>("/api/conversations", {
        method: "POST",
        body: JSON.stringify({ title: newTitle.trim(), source_agent: newAgent }),
      });
      setNewTitle("");
      setCreating(false);
      await onChanged();
      onSelect(created.id);
      setDetail(created);
      notify("Conversation created");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to create conversation");
    }
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !msgText.trim()) return;
    try {
      await api(`/api/conversations/${encodeURIComponent(detail.id)}/messages`, {
        method: "POST",
        body: JSON.stringify({ role: msgRole, content: msgText.trim() }),
      });
      setMsgText("");
      const updated = await api<ConversationDetail>(`/api/conversations/${encodeURIComponent(detail.id)}`);
      setDetail(updated);
      await onChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to send message");
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("Delete this conversation?")) return;
    await api(`/api/conversations/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (selectedId === id) onSelect(null);
    await onChanged();
    notify("Conversation deleted");
  }

  return (
    <div className="convo-layout">
      <div className="card convo-sidebar">
        <div className="row-between">
          <strong style={{ fontSize: 14 }}>Threads ({filtered.length})</strong>
          <button className="btn btn-primary btn-sm" onClick={() => setCreating((v) => !v)}>
            <Plus size={14} /> New
          </button>
        </div>

        <input
          className="input"
          placeholder="Filter conversations…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        {creating && (
          <form onSubmit={handleCreate} className="stack" style={{ padding: 10, borderRadius: 9, background: "var(--surface-alt)", border: "1px solid var(--border)" }}>
            <input
              className="input"
              placeholder="Thread title"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              autoFocus
              required
            />
            <select className="input" value={newAgent} onChange={(e) => setNewAgent(e.target.value)}>
              <option value="antigravity">antigravity</option>
              <option value="claude">claude</option>
              <option value="gemini">gemini</option>
              <option value="cursor">cursor</option>
              <option value="manual">manual</option>
            </select>
            <div className="row">
              <button type="submit" className="btn btn-primary btn-sm flex-1">Create</button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCreating(false)}>Cancel</button>
            </div>
          </form>
        )}

        <div className="convo-list">
          {filtered.length === 0 ? (
            <div style={{ color: "var(--muted)", fontSize: 12.5, padding: 10 }}>No conversations yet.</div>
          ) : (
            filtered.map((c) => (
              <button
                key={c.id}
                className={`convo-item ${selectedId === c.id ? "active" : ""}`}
                onClick={() => onSelect(c.id)}
              >
                <div className="convo-item-title">{c.title}</div>
                <div className="convo-item-meta">
                  <span>{c.source_agent}</span>
                  <span>{c.message_count} · {relativeTime(c.updated_at)}</span>
                </div>
              </button>
            ))
          )}
        </div>
      </div>

      <div className="card convo-main">
        {!detail ? (
          <div style={{ margin: "auto", textAlign: "center", padding: 32, color: "var(--muted)" }}>
            <p style={{ fontSize: 14 }}>Select a conversation or create a new thread.</p>
          </div>
        ) : (
          <>
            <div className="convo-header">
              <div>
                <h3 style={{ fontSize: 15.5 }}>{detail.title}</h3>
                <div style={{ fontSize: 11.5, color: "var(--muted)" }}>
                  {detail.source_agent} · {detail.messages.length} message{detail.messages.length === 1 ? "" : "s"}
                </div>
              </div>
              <button className="btn btn-danger btn-sm" onClick={() => handleDelete(detail.id)}>
                <Trash2 size={14} /> Delete
              </button>
            </div>

            <div className="convo-messages">
              {detail.messages.length === 0 ? (
                <div style={{ color: "var(--muted)", fontSize: 13 }}>No messages yet. Add one below or let a connected AI agent log messages here.</div>
              ) : (
                detail.messages.map((m) => (
                  <div key={m.id} className={`msg-bubble ${m.role}`}>
                    <div className="msg-role">{m.role}</div>
                    <div>{m.content}</div>
                  </div>
                ))
              )}
            </div>

            <form className="convo-composer" onSubmit={handleSend}>
              <select className="input" value={msgRole} onChange={(e) => setMsgRole(e.target.value)}>
                <option value="user">user</option>
                <option value="assistant">assistant</option>
                <option value="system">system</option>
              </select>
              <input
                className="input flex-1"
                placeholder="Write a message to log in this thread…"
                value={msgText}
                onChange={(e) => setMsgText(e.target.value)}
                required
              />
              <button type="submit" className="btn btn-primary btn-sm">
                <Send size={14} /> Send
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
