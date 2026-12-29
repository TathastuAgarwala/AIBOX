import { useMemo, useState } from "react";
import { Check, Copy, Eye, EyeOff, KeyRound, PlugZap, Sparkles, Trash2 } from "lucide-react";
import type { AgentKey, ToolInfo } from "../types";
import { api, relativeTime } from "../types";

const SERVER_PATH = "C:/Users/Tathastu/Documents/AIMCP/dist/index.js";

interface ClientDef {
  id: string;
  name: string;
  sub: string;
  cat: string;
  kind: "json" | "cli" | "vscode" | "gemini-chat" | "rest";
  agent: string;
  configPath: string;
  steps: string[];
}

const CLIENTS: ClientDef[] = [
  {
    id: "antigravity",
    name: "Antigravity",
    sub: "mcp_config.json",
    cat: "AI Apps",
    kind: "json",
    agent: "antigravity",
    configPath: "C:\\Users\\<YOU>\\.gemini\\antigravity\\mcp_config.json",
    steps: [
      "Generate or select your Antigravity key in Step 2.",
      "Either click 'Copy AI Chat Setup Prompt' and paste it into Antigravity chat, OR manually paste the JSON below into your mcp_config.json file.",
      "Reload / restart Antigravity so the 13 memory tools appear.",
    ],
  },
  {
    id: "gemini-chat",
    name: "Google Gemini",
    sub: "Connected Apps · Custom MCP",
    cat: "AI Apps",
    kind: "gemini-chat",
    agent: "gemini",
    configPath: "Gemini → Connected Apps → Connect to an MCP server",
    steps: [
      "Generate a 'gemini' key in Step 2 (it auto-fills every field below).",
      "Open Gemini → Connected Apps → Connect to an MCP server.",
      "Copy each field from the table below, then paste the Authorize Popup Token and click Approve Access.",
    ],
  },
  {
    id: "claude-code",
    name: "Claude Code",
    sub: "CLI · mcp add",
    cat: "CLI",
    kind: "cli",
    agent: "claude-code",
    configPath: "Terminal / PowerShell",
    steps: [
      "Generate a 'claude-code' key in Step 2.",
      "Run the command below in your terminal (or paste the AI Chat Setup Prompt into Claude Code).",
      "Run `claude mcp list` to verify, then `/mcp` inside a session.",
    ],
  },
  {
    id: "claude-desktop",
    name: "Claude Desktop",
    sub: "claude_desktop_config.json",
    cat: "AI Apps",
    kind: "json",
    agent: "claude",
    configPath: "%APPDATA%\\Claude\\claude_desktop_config.json",
    steps: [
      "Generate a 'claude' key in Step 2.",
      "Open Claude Desktop → Settings → Developer → Edit Config.",
      "Paste the JSON snippet below, save, and fully restart Claude Desktop.",
    ],
  },
  {
    id: "gemini-cli",
    name: "Gemini CLI",
    sub: "~/.gemini/settings.json",
    cat: "CLI",
    kind: "json",
    agent: "gemini",
    configPath: "%USERPROFILE%\\.gemini\\settings.json",
    steps: [
      "Generate a 'gemini' key in Step 2.",
      "Open ~/.gemini/settings.json (or paste the AI Chat Setup Prompt into Gemini CLI).",
      "Add the mcpServers block below and restart Gemini CLI.",
    ],
  },
  {
    id: "cursor",
    name: "Cursor",
    sub: "~/.cursor/mcp.json",
    cat: "IDEs",
    kind: "json",
    agent: "cursor",
    configPath: "%USERPROFILE%\\.cursor\\mcp.json",
    steps: [
      "Generate a 'cursor' key in Step 2.",
      "Open Cursor → Settings → Tools & MCP → Add Custom MCP (or edit ~/.cursor/mcp.json).",
      "Paste the JSON below and toggle the server ON.",
    ],
  },
  {
    id: "windsurf",
    name: "Windsurf",
    sub: "mcp_config.json",
    cat: "IDEs",
    kind: "json",
    agent: "windsurf",
    configPath: "%USERPROFILE%\\.codeium\\windsurf\\mcp_config.json",
    steps: [
      "Generate a 'windsurf' key in Step 2.",
      "Paste the JSON below into Windsurf's MCP config file.",
      "Click Refresh in Windsurf's MCP panel.",
    ],
  },
  {
    id: "vscode",
    name: "VS Code",
    sub: ".vscode/mcp.json",
    cat: "IDEs",
    kind: "vscode",
    agent: "vscode",
    configPath: ".vscode/mcp.json",
    steps: [
      "Generate a 'vscode' key in Step 2.",
      "Create or open .vscode/mcp.json in your workspace.",
      "Paste the JSON below and start the server from the MCP view.",
    ],
  },
  {
    id: "rest",
    name: "REST / curl",
    sub: "HTTP API",
    cat: "API",
    kind: "rest",
    agent: "api",
    configPath: `${window.location.origin}/api`,
    steps: [
      "Generate an 'api' key in Step 2.",
      "Send POST requests to /api/remember or /api/recall on your live server URL.",
    ],
  },
];

interface Props {
  keys: AgentKey[];
  tools: ToolInfo[];
  onChanged: () => Promise<void>;
  notify: (msg: string) => void;
}

export default function ConnectPage({ keys, tools, onChanged, notify }: Props) {
  const [cat, setCat] = useState("All");
  const [selectedClient, setSelectedClient] = useState("antigravity");
  const [agentName, setAgentName] = useState("antigravity");
  const [activeKey, setActiveKey] = useState("");
  const [mintNote, setMintNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [testState, setTestState] = useState<{ status: "idle" | "testing" | "ok" | "err"; text: string }>({
    status: "idle",
    text: "not tested",
  });
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const visibleClients = useMemo(
    () => (cat === "All" ? CLIENTS : CLIENTS.filter((c) => c.cat === cat)),
    [cat]
  );

  const client = CLIENTS.find((c) => c.id === selectedClient) || CLIENTS[0];
  const keyVal = activeKey || "amk_your_agent_key";
  const mcpUrl = `${window.location.origin}/mcp`;

  const geminiFields = useMemo(
    () => [
      { id: "f-url", label: "MCP Server URL", value: mcpUrl },
      { id: "f-cid", label: "Client ID", value: "aimcp" },
      { id: "f-csec", label: "Client secret", value: "aimcp-secret" },
      { id: "f-tok", label: "Authorize Popup Token", value: keyVal },
    ],
    [mcpUrl, keyVal]
  );

  const snippet = useMemo(() => {
    if (client.kind === "gemini-chat") {
      return `MCP Server URL: ${mcpUrl}
Client ID:      aimcp
Client secret:  aimcp-secret
Authorize Popup: Paste ${keyVal} and click Approve Access`;
    }
    if (client.kind === "cli") {
      return `claude mcp add aimcp-memory -e DEFAULT_AGENT_NAME=${client.agent} -e AIMCP_AGENT_KEY=${keyVal} -- node ${SERVER_PATH}`;
    }
    if (client.kind === "vscode") {
      return JSON.stringify(
        {
          servers: {
            "aimcp-memory": {
              type: "stdio",
              command: "node",
              args: [SERVER_PATH],
              env: { DEFAULT_AGENT_NAME: client.agent, AIMCP_AGENT_KEY: keyVal },
            },
          },
        },
        null,
        2
      );
    }
    if (client.kind === "rest") {
      return `curl -X POST ${window.location.origin}/api/recall \\\n  -H "Content-Type: application/json" \\\n  -H "X-AIMCP-Key: ${keyVal}" \\\n  -d '{"query":"project rules","depth":2}'`;
    }
    return JSON.stringify(
      {
        mcpServers: {
          "aimcp-memory": {
            command: "node",
            args: [SERVER_PATH],
            env: { DEFAULT_AGENT_NAME: client.agent, AIMCP_AGENT_KEY: keyVal },
          },
        },
      },
      null,
      2
    );
  }, [client, keyVal]);

  const chatAutoSetupPrompt = useMemo(() => {
    if (client.kind === "gemini-chat" || client.kind === "rest") {
      return `Use my personal AIMCP memory hub (key: ${keyVal}, agent: "${client.agent}", endpoint: ${window.location.origin}/api). Recall my saved context when relevant and help me store new decisions, preferences, and conversation summaries.`;
    }
    if (client.kind === "cli") {
      return `Set up my personal AIMCP memory MCP server right now by running this command (or adding it to MCP settings), keeping any existing MCP servers intact:\n\n${snippet}\n\nThen verify the connection with memory_stats.`;
    }
    return `Set up my personal AIMCP memory MCP server for ${client.name} right now.
Add or merge this "aimcp-memory" entry into ${client.configPath} (preserving any existing mcpServers):

${snippet}

Once added, let me know so I can reload ${client.name} and verify memory_stats.`;
  }, [client, keyVal, snippet]);

  const promptText = `You are connected to my personal AIMCP memory server.
Tag saved memories with source_agent: "${client.agent}".

Workflow:
1. Call memory_recall(query, depth=2) before answering project-specific questions.
2. Save preferences, decisions, and key facts using memory_remember (decay_protected=true for permanent rules).
3. Use convo_start and convo_log to store important conversations.`;

  async function copyText(id: string, text: string, label: string) {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    notify(`${label} copied`);
    setTimeout(() => setCopiedId(null), 1600);
  }

  async function handleMint() {
    try {
      const created = await api<{ id: string; agent_name: string; api_key: string; key_preview: string }>("/api/keys", {
        method: "POST",
        body: JSON.stringify({ agent_name: agentName.trim() || client.agent, can_read: true, can_write: true }),
      });
      setActiveKey(created.api_key);
      setRevealed((prev) => ({ ...prev, [created.id]: created.api_key }));
      setMintNote({ ok: true, text: `Created key for ${created.agent_name} (${created.key_preview}). Snippet & AI Setup Prompt updated!` });
      await onChanged();
    } catch (err) {
      setMintNote({ ok: false, text: err instanceof Error ? err.message : "Failed to create key" });
    }
  }

  async function handleTest() {
    setTestState({ status: "testing", text: "testing…" });
    try {
      const res = await api<{ db_latency_ms: number; key_status: string; agent_name: string | null; mcp_tools_count: number }>(
        "/api/test-connection",
        {
          method: "POST",
          body: JSON.stringify({ api_key: activeKey || undefined }),
        }
      );
      const keyInfo =
        res.key_status === "valid"
          ? ` · key valid (${res.agent_name})`
          : res.key_status === "invalid"
          ? " · key invalid"
          : "";
      setTestState({
        status: res.key_status === "invalid" ? "err" : "ok",
        text: `Connected · ${res.db_latency_ms} ms · ${res.mcp_tools_count} tools${keyInfo}`,
      });
      await onChanged();
    } catch (err) {
      setTestState({ status: "err", text: err instanceof Error ? err.message : "Connection failed" });
    }
  }

  async function handleToggleReveal(id: string) {
    if (revealed[id]) {
      const next = { ...revealed };
      delete next[id];
      setRevealed(next);
      return;
    }
    const res = await api<{ api_key: string }>(`/api/keys/${encodeURIComponent(id)}/reveal`, { method: "POST" });
    setRevealed((prev) => ({ ...prev, [id]: res.api_key }));
  }

  async function handleRevoke(id: string) {
    if (!confirm("Revoke this agent key?")) return;
    await api(`/api/keys/${encodeURIComponent(id)}`, { method: "DELETE" });
    const next = { ...revealed };
    delete next[id];
    setRevealed(next);
    await onChanged();
    notify("Key revoked");
  }

  return (
    <div className="page-stack">
      <div className="card hero">
        <div>
          <div className="eyebrow">Easy 1-Minute Setup</div>
          <h2>Connect any AI tool — or let the AI set itself up</h2>
          <p>Pick your tool below, generate a key, then either paste the JSON config or copy the AI Chat Setup Prompt.</p>
        </div>
        <button className="btn btn-primary" onClick={() => copyText("hero-prompt", chatAutoSetupPrompt, "AI Chat Setup Prompt")}>
          {copiedId === "hero-prompt" ? <Check size={15} /> : <Sparkles size={15} />}
          Copy AI Chat Setup Prompt
        </button>
      </div>

      <div className="card">
        <div className="row-between wrap card-head">
          <div>
            <h3>Step 1 · Choose an AI Client</h3>
            <p>Select the tool you want to connect to your personal memory.</p>
          </div>
          <div className="chip-row">
            {["All", "AI Apps", "CLI", "IDEs", "API"].map((c) => (
              <button key={c} className={`chip ${cat === c ? "active" : ""}`} onClick={() => setCat(c)}>
                {c}
              </button>
            ))}
          </div>
        </div>
        <div className="client-grid">
          {visibleClients.map((c) => (
            <button
              key={c.id}
              className={`client-card ${selectedClient === c.id ? "active" : ""}`}
              onClick={() => {
                setSelectedClient(c.id);
                setAgentName(c.agent);
              }}
            >
              <div className="client-title">{c.name}</div>
              <div className="client-sub">{c.sub}</div>
            </button>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h3>Step 2 · Create or Paste an Agent Key</h3>
          <p>Issue a dedicated <code>amk_…</code> key for <strong>{client.name}</strong> (or paste an existing one).</p>
        </div>
        <div className="row wrap">
          <input
            className="input"
            style={{ width: 200 }}
            placeholder="Agent name"
            value={agentName}
            onChange={(e) => setAgentName(e.target.value)}
          />
          <button className="btn btn-primary" onClick={handleMint}>
            <KeyRound size={15} /> Generate Key
          </button>
          <input
            className="input flex-1"
            placeholder="or paste an existing amk_… key"
            value={activeKey}
            onChange={(e) => setActiveKey(e.target.value)}
          />
        </div>
        {mintNote && <div className={`callout mt-12 ${mintNote.ok ? "" : "err"}`}>{mintNote.text}</div>}
      </div>

      <div className="card">
        <div className="row-between wrap card-head">
          <div>
            <h3>Step 3 · How to Set Up {client.name}</h3>
            <p>Config location: <code>{client.configPath}</code></p>
          </div>
          <div className="row">
            <button className="btn btn-teal btn-sm" onClick={() => copyText("auto-setup", chatAutoSetupPrompt, "AI Chat Setup Prompt")}>
              {copiedId === "auto-setup" ? <Check size={14} /> : <Sparkles size={14} />} Copy AI Chat Prompt
            </button>
            <button className="btn btn-secondary btn-sm" onClick={() => copyText("snippet", snippet, "Config Snippet")}>
              {copiedId === "snippet" ? <Check size={14} /> : <Copy size={14} />} Copy Config
            </button>
          </div>
        </div>

        <ol className="steps-list">
          {client.steps.map((s, idx) => (
            <li key={idx}>{s}</li>
          ))}
        </ol>

        {client.kind === "gemini-chat" && (
          <div className="table-wrap mt-12">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Dialog Field</th>
                  <th>Exact Value to Enter</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {geminiFields.map((f) => (
                  <tr key={f.id}>
                    <td><strong>{f.label}</strong></td>
                    <td><code>{f.value}</code></td>
                    <td className="text-right">
                      <button
                        className="btn btn-secondary btn-sm"
                        onClick={() => copyText(f.id, f.value, f.label)}
                      >
                        {copiedId === f.id ? <Check size={13} /> : <Copy size={13} />} Copy
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <pre className="code-box mt-12">{snippet}</pre>
        {client.kind === "gemini-chat" && (
          <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 8 }}>
            Gemini auto-discovers <code>/.well-known/oauth-protected-resource</code> and opens <code>/oauth/authorize</code> for your <code>amk_…</code> key.
          </p>
        )}
      </div>

      <div className="card">
        <div className="card-head">
          <h3>Step 4 · Test Live Connection</h3>
          <p>Verifies cloud storage response speed, tool readiness, and your active key.</p>
        </div>
        <div className="row wrap">
          <button className="btn btn-teal" onClick={handleTest} disabled={testState.status === "testing"}>
            <PlugZap size={15} /> Test Connection
          </button>
          <span className={`status-badge ${testState.status === "ok" ? "ok" : testState.status === "err" ? "err" : ""}`}>
            {testState.text}
          </span>
        </div>
      </div>

      <div className="card">
        <div className="row-between card-head">
          <div>
            <h3>Step 5 · Optional Memory Behavior Prompt</h3>
            <p>Paste into your AI's custom instructions so it automatically recalls &amp; saves context.</p>
          </div>
          {activeKey && (
            <button className="btn btn-secondary btn-sm" onClick={() => copyText("prompt", promptText, "Prompt")}>
              {copiedId === "prompt" ? <Check size={14} /> : <Copy size={14} />} Copy Prompt
            </button>
          )}
        </div>
        {!activeKey ? (
          <div className="locked-box">Generate or paste an <code>amk_…</code> key in Step 2 to unlock your prompt.</div>
        ) : (
          <pre className="code-box">{promptText}</pre>
        )}
      </div>

      <div className="card">
        <div className="card-head">
          <h3>Active Agent Keys</h3>
          <p>Click Copy or Reveal to reuse any existing key in Step 2.</p>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Agent</th>
                <th>Key</th>
                <th>Last Used</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {keys.length === 0 ? (
                <tr>
                  <td colSpan={4} style={{ color: "var(--muted)", textAlign: "center", padding: 18 }}>
                    No keys yet. Create one in Step 2 above.
                  </td>
                </tr>
              ) : (
                keys.map((k) => (
                  <tr key={k.id}>
                    <td><strong>{k.agent_name}</strong></td>
                    <td><code>{revealed[k.id] || k.key_preview}</code></td>
                    <td style={{ color: "var(--muted)" }}>{relativeTime(k.last_used_at)}</td>
                    <td className="text-right">
                      <div className="row" style={{ justifyContent: "flex-end" }}>
                        <button className="btn btn-secondary btn-sm" onClick={() => handleToggleReveal(k.id)} title="Reveal / Hide">
                          {revealed[k.id] ? <EyeOff size={13} /> : <Eye size={13} />}
                        </button>
                        <button
                          className="btn btn-secondary btn-sm"
                          title="Copy & Use in Step 2"
                          onClick={async () => {
                            const full =
                              revealed[k.id] ||
                              (await api<{ api_key: string }>(`/api/keys/${encodeURIComponent(k.id)}/reveal`, { method: "POST" })).api_key;
                            setActiveKey(full);
                            copyText(k.id, full, "Key");
                          }}
                        >
                          <Copy size={13} />
                        </button>
                        <button className="btn btn-danger btn-sm" onClick={() => handleRevoke(k.id)} title="Revoke">
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h3>Available Tools ({tools.length})</h3>
          <p>Exposed automatically to every connected AI client.</p>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Tool</th>
                <th>Group</th>
                <th>Purpose</th>
              </tr>
            </thead>
            <tbody>
              {tools.map((t) => (
                <tr key={t.name}>
                  <td><code>{t.name}</code></td>
                  <td><span className="pill">{t.group}</span></td>
                  <td style={{ color: "var(--muted)" }}>{t.purpose}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
