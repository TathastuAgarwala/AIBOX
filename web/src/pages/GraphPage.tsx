import React, { useEffect, useMemo, useRef, useState } from "react";
import { Plus, RotateCcw, Trash2, X } from "lucide-react";
import type { MemoryEdge, MemoryNode, NodeDetail } from "../types";
import { api, colorForType } from "../types";

interface Props {
  nodes: MemoryNode[];
  edges: MemoryEdge[];
  highlightedIds: Set<string>;
  theme: "light" | "dark";
  onOpenRemember: () => void;
  onChanged: () => Promise<void>;
  notify: (msg: string) => void;
}

interface SimNode extends MemoryNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
}

export default function GraphPage({
  nodes,
  edges,
  highlightedIds,
  theme,
  onOpenRemember,
  onChanged,
  notify,
}: Props) {
  const [filter, setFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [selectedDetail, setSelectedDetail] = useState<NodeDetail | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simNodesRef = useRef<SimNode[]>([]);
  const cameraRef = useRef({ x: 0, y: 0, zoom: 1 });
  const dragRef = useRef<{ node: SimNode | null; moved: boolean; panning: boolean; lx: number; ly: number }>({
    node: null,
    moved: false,
    panning: false,
    lx: 0,
    ly: 0,
  });

  const types = useMemo(() => Array.from(new Set(nodes.map((n) => n.type))).sort(), [nodes]);

  const filteredNodes = useMemo(
    () =>
      nodes.filter((n) => {
        if (typeFilter && n.type !== typeFilter) return false;
        const q = filter.trim().toLowerCase();
        if (q && !n.name.toLowerCase().includes(q) && !n.type.toLowerCase().includes(q)) return false;
        return true;
      }),
    [nodes, filter, typeFilter]
  );

  const keptIds = useMemo(() => new Set(filteredNodes.map((n) => n.id)), [filteredNodes]);
  const filteredEdges = useMemo(
    () => edges.filter((e) => keptIds.has(e.source_id) && keptIds.has(e.target_id)),
    [edges, keptIds]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const rect = canvas?.parentElement?.getBoundingClientRect();
    const cx = (rect?.width || 800) / 2;
    const cy = (rect?.height || 520) / 2;
    const prevMap = new Map(simNodesRef.current.map((n) => [n.id, n]));

    simNodesRef.current = filteredNodes.map((n, i) => {
      const prev = prevMap.get(n.id);
      const angle = (i / Math.max(1, filteredNodes.length)) * Math.PI * 2;
      const radius = Math.min(200, 75 + filteredNodes.length * 7);
      return {
        ...n,
        x: prev ? prev.x : cx + Math.cos(angle) * radius,
        y: prev ? prev.y : cy + Math.sin(angle) * radius,
        vx: 0,
        vy: 0,
        r: 13 + Math.round(n.importance * 9),
      };
    });
  }, [filteredNodes]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const resize = () => {
      const rect = canvas.parentElement?.getBoundingClientRect();
      if (!rect || !rect.width || !rect.height) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = rect.width * dpr;
      canvas.height = rect.height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    let raf = 0;
    const render = () => {
      const rect = canvas.parentElement?.getBoundingClientRect();
      if (rect && rect.width && rect.height) {
        const cx = rect.width / 2;
        const cy = rect.height / 2;
        const sNodes = simNodesRef.current;
        const byId = new Map(sNodes.map((n) => [n.id, n]));

        // Forces
        for (let i = 0; i < sNodes.length; i++) {
          for (let j = i + 1; j < sNodes.length; j++) {
            const a = sNodes[i];
            const b = sNodes[j];
            let dx = b.x - a.x;
            let dy = b.y - a.y;
            const dSq = dx * dx + dy * dy + 1;
            const d = Math.sqrt(dSq);
            const f = 3200 / dSq;
            dx /= d;
            dy /= d;
            a.vx -= dx * f;
            a.vy -= dy * f;
            b.vx += dx * f;
            b.vy += dy * f;
          }
        }
        for (const e of filteredEdges) {
          const a = byId.get(e.source_id);
          const b = byId.get(e.target_id);
          if (!a || !b) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const d = Math.sqrt(dx * dx + dy * dy) || 1;
          const f = (d - 140) * 0.015;
          a.vx += (dx / d) * f;
          a.vy += (dy / d) * f;
          b.vx -= (dx / d) * f;
          b.vy -= (dy / d) * f;
        }
        for (const n of sNodes) {
          if (dragRef.current.node === n) continue;
          n.vx = (n.vx + (cx - n.x) * 0.004) * 0.85;
          n.vy = (n.vy + (cy - n.y) * 0.004) * 0.85;
          n.x += n.vx;
          n.y += n.vy;
        }

        // Draw
        const isDark = theme === "dark";
        const cam = cameraRef.current;
        ctx.clearRect(0, 0, rect.width, rect.height);
        ctx.save();
        ctx.translate(cx + cam.x, cy + cam.y);
        ctx.scale(cam.zoom, cam.zoom);
        ctx.translate(-cx, -cy);

        ctx.font = "10px -apple-system, sans-serif";
        ctx.textAlign = "center";
        for (const e of filteredEdges) {
          const a = byId.get(e.source_id);
          const b = byId.get(e.target_id);
          if (!a || !b) continue;
          const active =
            selectedDetail?.node.id === e.source_id ||
            selectedDetail?.node.id === e.target_id ||
            (highlightedIds.has(e.source_id) && highlightedIds.has(e.target_id));
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.strokeStyle = active ? "#4f46e5" : isDark ? "rgba(148,163,184,0.28)" : "rgba(100,116,139,0.3)";
          ctx.lineWidth = active ? 2.2 : 1.2;
          ctx.stroke();
          ctx.fillStyle = active ? (isDark ? "#e2e8f0" : "#0f172a") : isDark ? "#94a3b8" : "#64748b";
          ctx.fillText(e.relation, (a.x + b.x) / 2, (a.y + b.y) / 2 - 4);
        }

        for (const n of sNodes) {
          const col = colorForType(n.type);
          const isSel = selectedDetail?.node.id === n.id;
          const isHi = highlightedIds.has(n.id);
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.r + (isSel ? 4 : 0), 0, Math.PI * 2);
          ctx.fillStyle = col;
          ctx.fill();
          if (isSel || isHi) {
            ctx.lineWidth = 3;
            ctx.strokeStyle = isSel ? (isDark ? "#ffffff" : "#0f172a") : "#0d9488";
            ctx.stroke();
          }
          ctx.fillStyle = isDark ? "#f1f5f9" : "#0f172a";
          ctx.font = "600 12px -apple-system, sans-serif";
          ctx.fillText(n.name, n.x, n.y + n.r + 14);
        }

        ctx.restore();
      }
      raf = requestAnimationFrame(render);
    };
    raf = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, [filteredEdges, highlightedIds, selectedDetail, theme]);

  function toWorld(sx: number, sy: number) {
    const rect = canvasRef.current!.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const cam = cameraRef.current;
    return { x: (sx - cx - cam.x) / cam.zoom + cx, y: (sy - cy - cam.y) / cam.zoom + cy };
  }

  function handleDown(e: React.MouseEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const w = toWorld(sx, sy);
    let hit: SimNode | null = null;
    for (let i = simNodesRef.current.length - 1; i >= 0; i--) {
      const n = simNodesRef.current[i];
      if ((w.x - n.x) ** 2 + (w.y - n.y) ** 2 <= (n.r + 5) ** 2) {
        hit = n;
        break;
      }
    }
    dragRef.current = { node: hit, moved: false, panning: !hit, lx: sx, ly: sy };
  }

  function handleMove(e: React.MouseEvent<HTMLCanvasElement>) {
    const d = dragRef.current;
    if (!d.node && !d.panning) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    if (d.node) {
      const w = toWorld(sx, sy);
      d.node.x = w.x;
      d.node.y = w.y;
      d.moved = true;
    } else if (d.panning) {
      cameraRef.current.x += sx - d.lx;
      cameraRef.current.y += sy - d.ly;
    }
    d.lx = sx;
    d.ly = sy;
  }

  async function handleUp() {
    const d = dragRef.current;
    if (d.node && !d.moved) {
      try {
        const detail = await api<NodeDetail>(`/api/node/${encodeURIComponent(d.node.id)}`);
        setSelectedDetail(detail);
      } catch (err) {
        notify(err instanceof Error ? err.message : "Failed to load node");
      }
    }
    dragRef.current = { node: null, moved: false, panning: false, lx: 0, ly: 0 };
  }

  async function handleDelete(id: string) {
    if (!confirm("Delete this item and its links?")) return;
    await api(`/api/node/${encodeURIComponent(id)}`, { method: "DELETE" });
    setSelectedDetail(null);
    await onChanged();
    notify("Item deleted");
  }

  return (
    <>
      <div className="graph-toolbar">
        <input
          className="input flex-1"
          style={{ maxWidth: 320 }}
          placeholder="Filter graph items…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <select className="input" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
          <option value="">All Categories</option>
          {types.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
        <button className="btn btn-secondary btn-sm" onClick={() => { cameraRef.current = { x: 0, y: 0, zoom: 1 }; }}>
          <RotateCcw size={14} /> Reset
        </button>
        <button className="btn btn-primary btn-sm" onClick={onOpenRemember}>
          <Plus size={14} /> Add Memory
        </button>
      </div>

      <div className="graph-stage">
        <canvas
          ref={canvasRef}
          onMouseDown={handleDown}
          onMouseMove={handleMove}
          onMouseUp={handleUp}
          onMouseLeave={handleUp}
          onWheel={(e) => {
            cameraRef.current.zoom = Math.max(0.35, Math.min(2.6, cameraRef.current.zoom * (e.deltaY < 0 ? 1.1 : 0.9)));
          }}
        />

        {filteredNodes.length === 0 && (
          <div className="graph-empty">
            <h3>No memories in your graph yet</h3>
            <p>Add your first memory or let a connected AI agent start saving context.</p>
            <button className="btn btn-primary" onClick={onOpenRemember}>Add First Memory</button>
          </div>
        )}

        <div className="graph-legend">
          {types.map((t) => (
            <div className="legend-item" key={t}>
              <span className="legend-dot" style={{ background: colorForType(t) }} />
              {t}
            </div>
          ))}
        </div>

        {selectedDetail && (
          <aside className="inspector">
            <div className="inspector-head">
              <div>
                <span className="pill" style={{ background: `${colorForType(selectedDetail.node.type)}1a`, color: colorForType(selectedDetail.node.type) }}>
                  {selectedDetail.node.type}
                </span>
                <h3 style={{ marginTop: 4, fontSize: 15 }}>{selectedDetail.node.name}</h3>
              </div>
              <button className="btn-icon" onClick={() => setSelectedDetail(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="inspector-body">
              <div>{selectedDetail.node.summary || "No summary recorded."}</div>
              <div className="row-between" style={{ fontSize: 11.5, color: "var(--muted)" }}>
                <span>agent: {selectedDetail.node.source_agent}</span>
                <span>weight: {selectedDetail.node.importance.toFixed(2)}</span>
              </div>
              {selectedDetail.outgoing.length > 0 && (
                <div className="list-stack">
                  <div className="nav-section" style={{ paddingLeft: 0 }}>Outgoing</div>
                  {selectedDetail.outgoing.map((e, i) => (
                    <div className="edge-chip" key={i}>
                      <strong>→ {e.relation}</strong>
                      <span>{e.target_name}</span>
                    </div>
                  ))}
                </div>
              )}
              {selectedDetail.incoming.length > 0 && (
                <div className="list-stack">
                  <div className="nav-section" style={{ paddingLeft: 0 }}>Incoming</div>
                  {selectedDetail.incoming.map((e, i) => (
                    <div className="edge-chip" key={i}>
                      <strong>← {e.relation}</strong>
                      <span>{e.source_name}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="inspector-foot">
              <button className="btn btn-danger btn-sm" onClick={() => handleDelete(selectedDetail.node.id)}>
                <Trash2 size={14} /> Delete
              </button>
            </div>
          </aside>
        )}
      </div>
    </>
  );
}
