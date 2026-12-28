import { BaseEdge, getSmoothStepPath, type EdgeProps } from "@xyflow/react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Hop } from "@/features/preview";
import { useCalm } from "@/lib/prefs";
import { branch } from "./step-node";

type NodeState = "active" | "done" | "idle";
type Run = { nodes: Map<string, NodeState>; edge: string | null; done: Set<string> };
const NONE: Run = { nodes: new Map(), edge: null, done: new Set() };
export const RunContext = createContext<Run>(NONE);
export const useRun = () => useContext(RunContext);

const STEP = 620, TRAVEL = 520;

/** Plays a path over the canvas: a step lights up, then the signal travels to the next one. */
export function usePlayer(all: string[]) {
  const [path, setPath] = useState<Hop[] | null>(null);
  const [tick, setTick] = useState(0); // even: on a step, odd: on the line after it
  const calm = useCalm();
  const last = path ? path.length * 2 - 2 : 0;
  useEffect(() => {
    if (!path || tick >= last) return;
    const t = setTimeout(() => setTick(tick + 1), calm ? 350 : tick % 2 ? TRAVEL : STEP);
    return () => clearTimeout(t);
  }, [path, tick, last, calm]);
  const ids = useRef(all);
  ids.current = all;
  const run = useMemo<Run>(() => {
    if (!path) return NONE;
    const at = Math.floor(tick / 2), nodes = new Map<string, NodeState>(ids.current.map((id) => [id, "idle"])), done = new Set<string>();
    path.slice(0, at + 1).forEach((h, i) => { nodes.set(h.node, i === at && tick < last ? "active" : "done"); if (h.handle && i < at) done.add(`${h.node}:${h.handle}`); });
    const h = path[at];
    return { nodes, done, edge: tick % 2 && h.handle ? `${h.node}:${h.handle}` : null };
  }, [path, tick, last]);
  const play = useCallback((p: Hop[]) => { setPath(p.length ? p : null); setTick(0); }, []);
  const stop = useCallback(() => setPath(null), []);
  return { run, play, stop, playing: !!path, finished: !!path && tick >= last, at: path ? Math.floor(tick / 2) + 1 : 0, total: path?.length ?? 0, node: path?.[Math.floor(tick / 2)]?.node };
}

/** A line whose colour names its branch. During a run a signal travels along it. */
export function SignalEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, sourceHandleId, selected, interactionWidth, data }: EdgeProps) {
  const { edge, done, nodes } = useRun();
  const [d] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 16, centerY: data?.low as number | undefined });
  const color = branch(sourceHandleId), lit = done.has(id) || edge === id;
  return (
    <>
      <BaseEdge id={id} path={d} interactionWidth={interactionWidth} style={{ strokeWidth: selected ? 2.5 : 1.75, stroke: selected ? "var(--gold)" : `color-mix(in srgb, ${color} ${lit ? 100 : nodes.size ? 22 : 55}%, var(--line-strong))`, transition: "stroke 200ms" }} />
      {edge === id && <g className="signal" aria-hidden><circle r="9" fill={color} opacity="0.22" style={{ offsetPath: `path("${d}")` }} /><circle r="4" fill="var(--champagne)" style={{ offsetPath: `path("${d}")` }} /></g>}
    </>
  );
}
export const edgeTypes = { signal: SignalEdge };
