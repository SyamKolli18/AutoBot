import { Background, BackgroundVariant, ReactFlow, ReactFlowProvider, useNodesInitialized, useReactFlow } from "@xyflow/react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Segmented } from "@/components/ui/display";
import { toFlow } from "@/features/flow/model";
import { edgeTypes, RunContext, usePlayer } from "@/features/flow/run";
import { CatalogContext, StepNode } from "@/features/flow/step-node";
import { SCENARIOS, trace, type Scenario } from "@/features/preview";
import { previewGraph } from "@/features/preview-graph";
import { usePrefs } from "@/lib/prefs";
import type { Catalog, Wizard } from "@/lib/types";

const wizard = {
  trigger: "comment", media_scope: "all", media_ids: [], match: "whole_word", keywords: ["PROMPT", "SEND"], excluded: [], opening_text: "Thanks for your comment! Tap below to get it.", opening_button: "GET PROMPT", opening_fallback: "", opening_keywords: ["GET"],
  public_reply_enabled: false, public_replies: ["Sent you a DM 📩"], require_follow: true, follow_text: "Follow the account to unlock it.", follow_button: "FOLLOW", verify_button: "I HAVE FOLLOWED", retry_text: "I can't see your follow yet.", retry_button: "CHECK AGAIN",
  unknown_text: "I couldn't check that. Try again in a moment.", unknown_button: "TRY AGAIN", resource_id: "demo", resource_text: "Here is your prompt pack.", resource_button: "OPEN PROMPT", collect_lead: false,
} as unknown as Wizard;
const LABELS: Record<string, [string, string[]]> = {
  "trigger.comment": ["Comment", ["out"]], "action.private_reply": ["Private reply", ["out"]], "action.public_reply": ["Public reply", ["out"]], "action.wait_interaction": ["Wait for an answer", ["interaction", "timeout"]], "action.verify_follower": ["Verify follower", ["following", "not_following", "unknown"]],
  "action.request_follow": ["Ask to follow", ["verify"]], "action.show_buttons": ["Show buttons", []], "action.send_resource": ["Send resource", ["out"]],
};
const catalog = { nodes: Object.entries(LABELS).map(([type, [label, handles]]) => ({ type, label, handles, defaults: {} })), templates: [] } as unknown as Catalog;
// Placed by hand: the way to the resource runs along the top, the detours lie below it.
const AT: Record<string, { x: number; y: number }> = { t: { x: 0, y: 130 }, o: { x: 285, y: 130 }, w: { x: 570, y: 130 }, v: { x: 855, y: 130 }, r: { x: 1710, y: 0 }, f: { x: 1140, y: 350 }, v2: { x: 1425, y: 330 }, f2: { x: 1710, y: 360 }, u: { x: 1710, y: 570 } };
const BELOW = 740; // lines that lead back run under all steps
/** The wizard's own flow without the public reply, which only adds length here. */
function shortGraph() {
  const g = previewGraph(wizard);
  return { nodes: g.nodes.filter((n) => n.id !== "p").map((n) => (n.id === "w" ? { ...n, config: { ...n.config, timeout_hours: 23 } } : n)), edges: g.edges.filter((e) => e.source !== "p").map((e) => (e.target === "p" ? { ...e, target: "w" } : e)) };
}
const nodeTypes = { step: StepNode };

function Canvas() {
  const graph = useMemo(shortGraph, []);
  const flow = useMemo(() => { const f = toFlow(graph); return { ...f, nodes: f.nodes.map((n) => ({ ...n, position: AT[n.id] ?? n.position })), edges: f.edges.map((e) => ((AT[e.target]?.x ?? 0) < (AT[e.source]?.x ?? 0) ? { ...e, data: { ...e.data, low: BELOW } } : e)) }; }, [graph]);
  const [who, setWho] = useState<Scenario>("new");
  const player = usePlayer(flow.nodes.map((n) => n.id));
  const { play } = player;
  const { fitView } = useReactFlow();
  const { light } = usePrefs();
  useEffect(() => { play(trace(graph, who).path); }, [who, graph, play]);
  useEffect(() => { if (!player.finished) return; const t = setTimeout(() => play(trace(graph, who).path), 2600); return () => clearTimeout(t); }, [player.finished, graph, who, play]);
  // On a small screen the whole map would be unreadable, so the view follows the signal instead.
  const width = useSyncExternalStore((f) => { window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, () => innerWidth);
  const small = width < 900;
  const measured = useNodesInitialized();
  useEffect(() => {
    if (!measured) return;
    const t = setTimeout(() => void fitView(small ? { nodes: [{ id: player.node ?? "t" }], minZoom: 0.85, maxZoom: 0.85, duration: 500 } : { padding: "28px" }), 60);
    return () => clearTimeout(t);
  }, [fitView, measured, width, small, small ? player.node : null]);
  return (
    <RunContext.Provider value={player.run}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><Segmented label="Person in the flow" value={who} onChange={setWho} options={SCENARIOS} /><p className="text-sm text-muted">Step {player.at} of {player.total}</p></div>
      <div className="h-[22rem] overflow-hidden rounded-2xl border border-line sm:h-[30rem]" aria-hidden inert>
        <ReactFlow nodes={flow.nodes} edges={flow.edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} defaultEdgeOptions={{ type: "signal" }} nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} panOnDrag={false} zoomOnScroll={false} zoomOnPinch={false} zoomOnDoubleClick={false} preventScrolling={false} forceColorMode={light ? "light" : "dark"} fitView fitViewOptions={{ padding: "28px" }} minZoom={0.1}>
          <Background variant={BackgroundVariant.Dots} gap={20} size={1.4} color="var(--line-strong)" />
        </ReactFlow>
      </div>
    </RunContext.Provider>
  );
}
export default function FlowShowcase() { return <CatalogContext.Provider value={catalog}><ReactFlowProvider><Canvas /></ReactFlowProvider></CatalogContext.Provider>; }
