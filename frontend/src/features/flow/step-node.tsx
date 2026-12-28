import { Handle, Position, useNodeConnections, type NodeProps } from "@xyflow/react";
import { CircleCheck, CircleX, Clock, FileDown, Flag, FlaskConical, GitBranch, Hourglass, MessageCircle, MessageSquareReply, MousePointerClick, Send, ShieldCheck, Tag, TriangleAlert, UserPlus, UserRoundPen, type LucideIcon } from "lucide-react";
import { createContext, useContext } from "react";
import type { Catalog } from "@/lib/types";
import { cn } from "@/lib/utils";
import { handlesOf, type FlowNode } from "./model";

export const CatalogContext = createContext<Catalog | null>(null);

const ICONS: Record<string, LucideIcon> = {
  "trigger.comment": MessageCircle, "trigger.dm_keyword": Send, "trigger.story_reply": MessageSquareReply, "trigger.manual": FlaskConical, "trigger.postback": MousePointerClick, "trigger.quick_reply": MousePointerClick,
  "action.send_message": Send, "action.public_reply": MessageCircle, "action.private_reply": MessageSquareReply, "action.send_resource": FileDown, "action.show_buttons": MousePointerClick, "action.request_follow": UserPlus,
  "action.verify_follower": ShieldCheck, "action.add_tag": Tag, "action.remove_tag": Tag, "action.update_contact": UserRoundPen, "action.wait_interaction": Hourglass, "action.delay": Clock, "action.end": Flag,
};
export const iconOf = (kind: string) => ICONS[kind] ?? GitBranch;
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
      <Handle type="source" position={Position.Right} id={handle} aria-label={`Output: ${label}`} style={connected ? undefined : { background: "var(--card)", borderColor: "var(--copper)" }} />
    </div>
  );
}

export function StepNode({ id, data, selected }: NodeProps<FlowNode>) {
  const spec = useContext(CatalogContext)?.nodes.find((n) => n.type === data.kind);
  const Icon = iconOf(data.kind);
  const trigger = data.kind.startsWith("trigger.");
  const outputs = handlesOf(data.kind, data.config, spec?.handles ?? []);
  const text = summary(data.kind, data.config);
  return (
    <div className={cn("w-60 rounded-xl border bg-card text-text shadow-lg", selected ? "border-gold" : data.issue === "error" ? "border-bad" : trigger ? "border-copper/70" : "border-line-strong")}>
      {!trigger && <Handle type="target" position={Position.Left} aria-label="Input" style={{ top: 26 }} />}
      <div className="flex items-center gap-2.5 px-3.5 pb-1.5 pt-3">
        <Icon className={cn("size-4 shrink-0", trigger ? "text-copper-ink" : "text-gold-ink")} aria-hidden />
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{spec?.label ?? data.kind}</span>
        {data.issue && (data.issue === "error" ? <CircleX className="size-4 text-bad-ink" aria-label="Has a problem" /> : <TriangleAlert className="size-4 text-warn" aria-label="Has a warning" />)}
        {!data.issue && data.kind === "action.end" && <CircleCheck className="size-4 text-faint" aria-hidden />}
      </div>
      {text && <div className="px-3.5 pb-2"><p className="line-clamp-2 break-words text-xs text-muted">{text}</p></div>}
      {outputs.length > 0 && <div className="border-t border-line py-1">{outputs.map((h) => <Output key={h} id={id} handle={h} label={handleLabel(h, data.config)} />)}</div>}
    </div>
  );
}
