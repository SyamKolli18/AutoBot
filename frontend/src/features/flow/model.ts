import type { Edge, Node } from "@xyflow/react";
import type { Graph } from "@/lib/types";

export type NodeData = { kind: string; config: Record<string, any>; issue?: "error" | "warning" };
export type FlowNode = Node<NodeData, "step">;
export type Snapshot = { nodes: FlowNode[]; edges: Edge[] };

export const newId = () => crypto.randomUUID().replaceAll("-", "").slice(0, 10);
const edge = (source: string, sourceHandle: string, target: string): Edge => ({ id: `${source}:${sourceHandle}`, source, sourceHandle, target });

export const toFlow = (g: Graph): Snapshot => ({
  nodes: g.nodes.map((n) => ({ id: n.id, type: "step", position: n.position, data: { kind: n.type, config: n.config } })),
  edges: g.edges.map((e) => edge(e.source, e.sourceHandle, e.target)),
});
export const toGraph = (s: Snapshot): Graph => ({
  nodes: s.nodes.map((n) => ({ id: n.id, type: n.data.kind, position: { x: Math.round(n.position.x), y: Math.round(n.position.y) }, config: n.data.config })),
  edges: s.edges.map((e) => ({ source: e.source, sourceHandle: e.sourceHandle ?? "out", target: e.target })),
});
/** Everything that changes behaviour, without positions. */
export const logicOf = (g: Graph) => JSON.stringify([g.nodes.map((n) => [n.id, n.type, n.config]), g.edges]);

/** Output handles of a step. Buttons create their own outputs. */
export function handlesOf(kind: string, config: Record<string, any>, base: string[]): string[] {
  if (kind !== "action.show_buttons") return base;
  const own = (config.buttons ?? []).filter((b: any) => b.type !== "web_url").map((b: any) => `btn:${b.id}`);
  return own.length ? [...own, "timeout"] : ["out"];
}

export function connect(edges: Edge[], source: string, handle: string, target: string): Edge[] {
  return [...edges.filter((e) => !(e.source === source && (e.sourceHandle ?? "out") === handle)), edge(source, handle, target)];
}

/** Drops connections whose output no longer exists, for example after a button was removed. */
export const prune = (edges: Edge[], id: string, handles: string[]) => edges.filter((e) => e.source !== id || handles.includes(e.sourceHandle ?? "out"));

/** Left-to-right layers. Back edges are ignored, so loops keep their reading order. */
export function autoLayout(s: Snapshot, gapX = 330, gapY = 40): Snapshot {
  const out = new Map(s.nodes.map((n) => [n.id, [] as string[]]));
  for (const e of s.edges) out.get(e.source)?.push(e.target);
  const layer = new Map<string, number>();
  const path = new Set<string>();
  const visit = (id: string, depth: number) => {
    if (path.has(id) || (layer.get(id) ?? -1) >= depth) return;
    layer.set(id, depth);
    path.add(id);
    for (const t of out.get(id) ?? []) visit(t, depth + 1);
    path.delete(id);
  };
  const targets = new Set(s.edges.map((e) => e.target));
  for (const n of s.nodes) if (n.data.kind.startsWith("trigger.") || !targets.has(n.id)) visit(n.id, 0);
  for (const n of s.nodes) if (!layer.has(n.id)) visit(n.id, 0);
  const columns: FlowNode[][] = [];
  for (const n of s.nodes) (columns[layer.get(n.id)!] ??= []).push(n);
  const parents = (id: string) => s.edges.filter((e) => e.target === id).map((e) => e.source);
  const y = new Map<string, number>();
  const placed = new Map<string, { x: number; y: number }>();
  columns.forEach((col, x) => {
    const wanted = (n: FlowNode) => { const p = parents(n.id).map((k) => y.get(k)).filter((v): v is number => v !== undefined); return p.length ? p.reduce((a, b) => a + b, 0) / p.length : 0; };
    let top = -Infinity;
    for (const n of [...col].sort((a, b) => wanted(a) - wanted(b))) {
      const at = Math.max(wanted(n), top);
      y.set(n.id, at);
      placed.set(n.id, { x: x * gapX, y: at });
      top = at + (n.measured?.height ?? 130) + gapY;
    }
  });
  return { nodes: s.nodes.map((n) => ({ ...n, position: placed.get(n.id)! })), edges: s.edges };
}

type Clip = { nodes: FlowNode[]; edges: Edge[] } | null;
let clipboard: Clip = null;
export const hasClip = () => !!clipboard;
export function copy(s: Snapshot): number {
  const picked = s.nodes.filter((n) => n.selected);
  if (picked.length) { const ids = new Set(picked.map((n) => n.id)); clipboard = structuredClone({ nodes: picked, edges: s.edges.filter((e) => ids.has(e.source) && ids.has(e.target)) }); }
  return picked.length;
}
export function paste(s: Snapshot, from: Clip = clipboard): Snapshot {
  if (!from) return s;
  const ids = new Map(from.nodes.map((n) => [n.id, newId()]));
  const nodes = from.nodes.map((n) => ({ ...structuredClone(n), id: ids.get(n.id)!, position: { x: n.position.x + 48, y: n.position.y + 48 }, selected: true }));
  if (from === clipboard) clipboard = { nodes: from.nodes.map((n) => ({ ...n, position: { x: n.position.x + 48, y: n.position.y + 48 } })), edges: from.edges };
  return { nodes: [...s.nodes.map((n) => ({ ...n, selected: false })), ...nodes], edges: [...s.edges, ...from.edges.map((e) => edge(ids.get(e.source)!, e.sourceHandle ?? "out", ids.get(e.target)!))] };
}
export function duplicate(s: Snapshot): Snapshot {
  const picked = s.nodes.filter((n) => n.selected);
  const ids = new Set(picked.map((n) => n.id));
  return picked.length ? paste(s, { nodes: picked, edges: s.edges.filter((e) => ids.has(e.source) && ids.has(e.target)) }) : s;
}
export function removeSelected(s: Snapshot): Snapshot {
  const gone = new Set(s.nodes.filter((n) => n.selected).map((n) => n.id));
  return { nodes: s.nodes.filter((n) => !gone.has(n.id)), edges: s.edges.filter((e) => !e.selected && !gone.has(e.source) && !gone.has(e.target)) };
}
