import { Handle, Position, useNodeConnections, type NodeProps } from "@xyflow/react";
import { CircleCheck, CircleX, Clock, FileDown, Flag, FlaskConical, GitBranch, Hourglass, MessageCircle, MessageSquareReply, MousePointerClick, Send, ShieldCheck, Tag, TriangleAlert, UserPlus, UserRoundPen, type LucideIcon } from "lucide-react";
import { createContext, useContext } from "react";
import type { Catalog } from "@/lib/types";
import { cn } from "@/lib/utils";
import { handlesOf, type FlowNode } from "./model";
import { useRun } from "./run";

export const CatalogContext = createContext<Catalog | null>(null);

const ICONS: Record<string, LucideIcon> = {
  "trigger.comment": MessageCircle, "trigger.dm_keyword": Send, "trigger.story_reply": MessageSquareReply, "trigger.manual": FlaskConical, "trigger.postback": MousePointerClick, "trigger.quick_reply": MousePointerClick,
  "action.send_message": Send, "action.public_reply": MessageCircle, "action.private_reply": MessageSquareReply, "action.send_resource": FileDown, "action.show_buttons": MousePointerClick, "action.request_follow": UserPlus,
  "action.verify_follower": ShieldCheck, "action.add_tag": Tag, "action.remove_tag": Tag, "action.update_contact": UserRoundPen, "action.wait_interaction": Hourglass, "action.delay": Clock, "action.end": Flag,
};
export const iconOf = (kind: string) => ICONS[kind] ?? GitBranch;
const GROUP: Record<string, string> = { Trigger: "border-copper/40 bg-copper/12 text-copper-ink", Condition: "border-info/35 bg-info/10 text-info", Action: "border-gold/35 bg-gold/10 text-gold-ink" };
/** Branch colours. The words beside each output say the same, so colour is never the only sign. */
export const branch = (h?: string | null) => ({ following: "var(--ok)", true: "var(--ok)", not_following: "var(--copper)", false: "var(--copper)", unknown: "var(--warn)", limit: "var(--bad)", timeout: "var(--faint)" }[h ?? ""] ?? "var(--gold)");
export const groupOf = (kind: string) => (kind.startsWith("trigger.") ? "Trigger" : kind.startsWith("condition.") ? "Condition" : "Action");

export function handleLabel(h: string, config: Record<string, any>): string {
  if (h.startsWith("btn:")) return config.buttons?.find((b: any) => `btn:${b.id}` === h)?.title || "Button";
  return { out: "Next", true: "Yes", false: "No", timeout: "No answer", interaction: "Answered", verify: "Asked to check", following: "Following", not_following: "Not following", unknown: "Could not check", limit: "Too many checks" }[h] ?? h;
}

/** One line that says what the step does with its current settings. */
export function summary(kind: string, c: Record<string, any>): string {
  if (kind.startsWith("trigger.")) {
    if (kind === "trigger.manual") return "Started from the simulator";
    if ("payload" in c) return c.payload || "No payload yet";
    return c.match === "any" ? "Any text" : c.keywords?.join(", ") || "No keywords yet";
  }
  switch (kind) {
    case "action.public_reply": return c.enabled ? c.variations?.[0] || "No reply yet" : "Turned off";
    case "action.wait_interaction": return `Up to ${c.timeout_hours} hours`;
    case "action.verify_follower": return "Asks Instagram, never the person";
    case "action.delay": return c.seconds < 120 ? `${c.seconds} seconds` : c.seconds < 7200 ? `${Math.round(c.seconds / 60)} minutes` : `${Math.round(c.seconds / 360) / 10} hours`;
    case "action.add_tag": case "action.remove_tag": case "condition.has_tag": return c.tag || "No tag yet";
    case "action.update_contact": return c.field ? `${c.field} = ${c.value}` : "No field yet";
    case "condition.keyword": return c.keywords?.join(", ") || "No keywords yet";
    default: return c.text ?? "";
  }
}

function Output({ id, handle, label }: { id: string; handle: string; label: string }) {
  const connected = useNodeConnections({ id, handleType: "source", handleId: handle }).length > 0;
  return (
    <div className="relative flex h-7 items-center justify-end pr-4 text-xs text-muted">
      <span className="truncate">{label}</span>
      <Handle type="source" position={Position.Right} id={handle} role="img" aria-label={`Output: ${label}`} style={connected ? { background: branch(handle) } : { background: "var(--card)", borderColor: "var(--copper)" }} />
    </div>
  );
}

export function StepNode({ id, data, selected }: NodeProps<FlowNode>) {
  const spec = useContext(CatalogContext)?.nodes.find((n) => n.type === data.kind);
  const Icon = iconOf(data.kind);
  const trigger = data.kind.startsWith("trigger.");
  const outputs = handlesOf(data.kind, data.config, spec?.handles ?? []);
  const text = summary(data.kind, data.config);
  const run = useRun().nodes.get(id);
  const group = groupOf(data.kind);
  return (
    <div data-run={run} className={cn("relative w-60 rounded-2xl border bg-card text-text shadow-pop transition-[border-color,box-shadow,opacity] duration-200", selected ? "border-gold ring-[3px] ring-gold/20" : data.issue === "error" ? "border-bad" : "border-line-strong hover:border-faint", run === "active" && "border-champagne ring-[3px] ring-gold/35", run === "idle" && "opacity-45")}>
      {!trigger && <Handle type="target" position={Position.Left} role="img" aria-label="Input" style={{ top: 28 }} />}
      <div className="flex items-center gap-2.5 px-3 pb-2 pt-3">
        <span className={cn("grid size-8 shrink-0 place-items-center rounded-[9px] border", GROUP[group])}><Icon className="size-4" aria-hidden /></span>
        <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold leading-tight">{spec?.label ?? data.kind}</span><span className="block text-[0.7rem] leading-tight text-faint">{group}</span></span>
        {data.issue && (data.issue === "error" ? <CircleX className="size-4 text-bad-ink" aria-label="Has a problem" /> : <TriangleAlert className="size-4 text-warn" aria-label="Has a warning" />)}
        {!data.issue && run === "done" && <CircleCheck className="size-4 text-ok" aria-label="Done in this run" />}
      </div>
      {text && <div className="px-3 pb-2.5"><p className="line-clamp-2 break-words text-xs text-muted">{text}</p></div>}
      {outputs.length > 0 && <div className="border-t border-line py-1">{outputs.map((h) => <Output key={h} id={id} handle={h} label={handleLabel(h, data.config)} />)}</div>}
    </div>
  );
}
