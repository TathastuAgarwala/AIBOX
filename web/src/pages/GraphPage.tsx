import React, { useEffect, useMemo, useRef, useState } from "react";
import { Minus, Plus, RotateCcw, Trash2, X } from "lucide-react";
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
  const [hoveredNode, setHoveredNode] = useState<{ node: SimNode; sx: number; sy: number } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simNodesRef = useRef<SimNode[]>([]);
  const hoveredIdRef = useRef<string | null>(null);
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
      const radius = Math.min(210, 85 + filteredNodes.length * 10);
      return {
        ...n,
        x: prev ? prev.x : cx + Math.cos(angle) * radius,
        y: prev ? prev.y : cy + Math.sin(angle) * radius,
        vx: 0,
        vy: 0,
        r: 15 + Math.round(n.importance * 9),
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

        // Physics
        for (let i = 0; i < sNodes.length; i++) {
          for (let j = i + 1; j < sNodes.length; j++) {
            const a = sNodes[i];
            const b = sNodes[j];
            let dx = b.x - a.x;
            let dy = b.y - a.y;
            const dSq = dx * dx + dy * dy + 1;
            const d = Math.sqrt(dSq);
            const f = 4600 / dSq;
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
          const f = (d - 165) * 0.016;
          a.vx += (dx / d) * f;
          a.vy += (dy / d) * f;
          b.vx -= (dx / d) * f;
          b.vy -= (dy / d) * f;
        }
        for (const n of sNodes) {
          if (dragRef.current.node === n) continue;
          n.vx = (n.vx + (cx - n.x) * 0.004) * 0.84;
          n.vy = (n.vy + (cy - n.y) * 0.004) * 0.84;
          n.x += n.vx;
          n.y += n.vy;
        }

        // Render
        const isDark = theme === "dark";
        const cam = cameraRef.current;
        const hovId = hoveredIdRef.current;
        const selId = selectedDetail?.node.id;

        ctx.clearRect(0, 0, rect.width, rect.height);
        ctx.save();
        ctx.translate(cx + cam.x, cy + cam.y);
        ctx.scale(cam.zoom, cam.zoom);
        ctx.translate(-cx, -cy);

        // Edges with arrowheads + pill labels
        for (const e of filteredEdges) {
          const a = byId.get(e.source_id);
          const b = byId.get(e.target_id);
          if (!a || !b) continue;

          const active =
            selId === e.source_id ||
            selId === e.target_id ||
            hovId === e.source_id ||
            hovId === e.target_id ||
            (highlightedIds.has(e.source_id) && highlightedIds.has(e.target_id));

          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.sqrt(dx * dx + dy * dy) || 1;
          const ux = dx / dist;
          const uy = dy / dist;
          const startX = a.x + ux * (a.r + 3);
          const startY = a.y + uy * (a.r + 3);
          const endX = b.x - ux * (b.r + 6);
          const endY = b.y - uy * (b.r + 6);

          ctx.beginPath();
          ctx.moveTo(startX, startY);
          ctx.lineTo(endX, endY);
          ctx.strokeStyle = active ? "#4f46e5" : isDark ? "rgba(148,163,184,0.34)" : "rgba(100,116,139,0.34)";
          ctx.lineWidth = active ? 2.2 : 1.4;
          ctx.stroke();

          // Arrowhead
          const headLen = 7;
          const angle = Math.atan2(dy, dx);
          ctx.beginPath();
          ctx.moveTo(endX, endY);
          ctx.lineTo(endX - headLen * Math.cos(angle - Math.PI / 6), endY - headLen * Math.sin(angle - Math.PI / 6));
          ctx.lineTo(endX - headLen * Math.cos(angle + Math.PI / 6), endY - headLen * Math.sin(angle + Math.PI / 6));
          ctx.closePath();
          ctx.fillStyle = active ? "#4f46e5" : isDark ? "rgba(148,163,184,0.55)" : "rgba(100,116,139,0.55)";
          ctx.fill();

          // Relation pill badge
          const mx = (startX + endX) / 2;
          const my = (startY + endY) / 2;
          ctx.font = "600 9.5px -apple-system, sans-serif";
          const tw = ctx.measureText(e.relation).width + 10;
          ctx.fillStyle = isDark ? "rgba(15, 23, 42, 0.9)" : "rgba(255, 255, 255, 0.92)";
          ctx.beginPath();
          ctx.roundRect(mx - tw / 2, my - 8, tw, 15, 6);
          ctx.fill();
          ctx.strokeStyle = active ? "rgba(79, 70, 229, 0.45)" : isDark ? "rgba(148,163,184,0.22)" : "rgba(100,116,139,0.22)";
          ctx.lineWidth = 1;
          ctx.stroke();

          ctx.fillStyle = active ? (isDark ? "#c7d2fe" : "#4338ca") : isDark ? "#94a3b8" : "#475569";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(e.relation, mx, my);
        }

        // Nodes with glow, ring, and clean label
        for (const n of sNodes) {
          const col = colorForType(n.type);
          const isSel = selId === n.id;
          const isHov = hovId === n.id;
          const isHi = highlightedIds.has(n.id);

          ctx.save();
          if (isSel || isHov || isHi) {
            ctx.shadowColor = isHi ? "#0d9488" : col;
            ctx.shadowBlur = isSel ? 20 : 14;
          } else {
            ctx.shadowColor = isDark ? "rgba(0,0,0,0.45)" : "rgba(15,23,42,0.14)";
            ctx.shadowBlur = 8;
          }

          ctx.beginPath();
          ctx.arc(n.x, n.y, n.r + (isSel || isHov ? 3 : 0), 0, Math.PI * 2);
          ctx.fillStyle = col;
          ctx.fill();
          ctx.restore();

          // Crisp inner border
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.r + (isSel || isHov ? 3 : 0), 0, Math.PI * 2);
          ctx.lineWidth = isSel || isHi ? 3 : 1.6;
          ctx.strokeStyle = isSel
            ? isDark ? "#ffffff" : "#0f172a"
            : isHi
            ? "#0d9488"
            : "rgba(255,255,255,0.65)";
          ctx.stroke();

          // Label pill
          const label = n.name.length > 22 ? `${n.name.slice(0, 20)}…` : n.name;
          ctx.font = "600 11.5px -apple-system, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "top";
          const lw = ctx.measureText(label).width + 12;
          const ly = n.y + n.r + 7;
          ctx.fillStyle = isDark ? "rgba(15, 23, 42, 0.85)" : "rgba(255, 255, 255, 0.9)";
          ctx.beginPath();
          ctx.roundRect(n.x - lw / 2, ly - 2, lw, 18, 6);
          ctx.fill();

          ctx.fillStyle = isDark ? "#f1f5f9" : "#0f172a";
          ctx.fillText(label, n.x, ly + 1);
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

  function findHit(wx: number, wy: number): SimNode | null {
    for (let i = simNodesRef.current.length - 1; i >= 0; i--) {
      const n = simNodesRef.current[i];
      if ((wx - n.x) ** 2 + (wy - n.y) ** 2 <= (n.r + 6) ** 2) return n;
    }
    return null;
  }

  function handleDown(e: React.MouseEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const w = toWorld(sx, sy);
    const hit = findHit(w.x, w.y);
    dragRef.current = { node: hit, moved: false, panning: !hit, lx: sx, ly: sy };
  }

  function handleMove(e: React.MouseEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const d = dragRef.current;

    if (d.node) {
      const w = toWorld(sx, sy);
      d.node.x = w.x;
      d.node.y = w.y;
      d.moved = true;
      setHoveredNode(null);
    } else if (d.panning) {
      cameraRef.current.x += sx - d.lx;
      cameraRef.current.y += sy - d.ly;
    } else {
      const w = toWorld(sx, sy);
      const hit = findHit(w.x, w.y);
      hoveredIdRef.current = hit ? hit.id : null;
      e.currentTarget.style.cursor = hit ? "pointer" : "grab";
      setHoveredNode(hit ? { node: hit, sx, sy } : null);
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
          onMouseLeave={() => {
            hoveredIdRef.current = null;
            setHoveredNode(null);
            handleUp();
          }}
          onWheel={(e) => {
            cameraRef.current.zoom = Math.max(0.35, Math.min(2.6, cameraRef.current.zoom * (e.deltaY < 0 ? 1.1 : 0.9)));
          }}
        />

        {/* Zoom Controls */}
        <div className="zoom-controls">
          <button
            className="btn btn-secondary btn-sm"
            title="Zoom in"
            onClick={() => { cameraRef.current.zoom = Math.min(2.6, cameraRef.current.zoom * 1.18); }}
          >
            <Plus size={14} />
          </button>
          <button
            className="btn btn-secondary btn-sm"
            title="Zoom out"
            onClick={() => { cameraRef.current.zoom = Math.max(0.35, cameraRef.current.zoom * 0.85); }}
          >
            <Minus size={14} />
          </button>
          <button
            className="btn btn-secondary btn-sm"
            title="Reset view"
            onClick={() => { cameraRef.current = { x: 0, y: 0, zoom: 1 }; }}
          >
            <RotateCcw size={14} />
          </button>
        </div>

        {/* Hover Tooltip */}
        {hoveredNode && !selectedDetail && (
          <div className="graph-tooltip" style={{ left: hoveredNode.sx + 14, top: hoveredNode.sy + 14 }}>
            <div className="row" style={{ marginBottom: 4 }}>
              <span className="pill" style={{ background: `${colorForType(hoveredNode.node.type)}1f`, color: colorForType(hoveredNode.node.type) }}>
                {hoveredNode.node.type}
              </span>
              <span style={{ fontSize: 11, color: "var(--muted)" }}>{hoveredNode.node.source_agent}</span>
            </div>
            <strong style={{ fontSize: 13 }}>{hoveredNode.node.name}</strong>
            {hoveredNode.node.summary && (
              <p style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 3 }}>{hoveredNode.node.summary}</p>
            )}
          </div>
        )}

        {filteredNodes.length === 0 && (
          <div className="graph-empty">
            <h3>No memories in your graph yet</h3>
            <p>Add your first memory or connect an AI tool to watch your memory graph grow.</p>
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
