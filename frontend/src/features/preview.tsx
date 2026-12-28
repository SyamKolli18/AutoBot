import { motion } from "framer-motion";
import { useMemo, useState } from "react";
import { Segmented } from "@/components/ui/display";
import type { Graph, GraphNode } from "@/lib/types";
import { cn } from "@/lib/utils";

export type Bubble = { from: "bot" | "user" | "public" | "note"; text: string; buttons?: string[]; node?: string };
export type Scenario = "follower" | "new" | "never" | "error";

/** One step of a run: the node, and the output it left through. */
export type Hop = { node: string; handle: string | null };

export const walk = (graph: Graph, scenario: Scenario): Bubble[] => trace(graph, scenario).bubbles;

/** Walks the draft the way the engine would and returns the conversation one kind of person sees, and the path it took. */
export function trace(graph: Graph, scenario: Scenario): { bubbles: Bubble[]; path: Hop[] } {
  const path: Hop[] = [];
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const next = (id: string, handle: string) => graph.edges.find((e) => e.source === id && e.sourceHandle === handle)?.target;
  const out: Bubble[] = [];
  let node: GraphNode | undefined = graph.nodes.find((n) => n.type.startsWith("trigger."));
  if (!node) return { bubbles: [{ from: "note", text: "Add a trigger to see the conversation." }], path };
  let checks = 0;
  let follow: "FOLLOWING" | "NOT_FOLLOWING" | "UNKNOWN" = "UNKNOWN";
  const seen = new Map<string, number>();
  for (let i = 0; i < 40 && node; i++) {
    const c = node.config, id: string = node.id;
    const visits = (seen.get(id) ?? 0) + 1;
    seen.set(id, visits);
    if (visits > 2) { out.push({ from: "note", text: "This part repeats each time the person tries again." }); break; }
    let handle = "out";
    const kind = node.type;
    if (kind === "trigger.comment") out.push({ from: "public", text: c.match === "any" ? "Any comment" : c.keywords?.[0] ?? "…", node: id });
    else if (kind === "trigger.dm_keyword") out.push({ from: "user", text: c.match === "any" ? "Any message" : c.keywords?.[0] ?? "…", node: id });
    else if (kind === "trigger.story_reply") out.push({ from: "user", text: c.keywords?.[0] ?? "Replied to your story ❤️", node: id });
    else if (kind.startsWith("trigger.")) out.push({ from: "note", text: "The person taps a button", node: id });
    else if (kind === "action.private_reply") out.push({ from: "bot", text: c.text, buttons: [c.button_label], node: id });
    else if (kind === "action.public_reply") { if (c.enabled && c.variations?.[0]) out.push({ from: "note", text: `Public reply: “${c.variations[0]}”`, node: id }); }
    else if (kind === "action.send_message") out.push({ from: "bot", text: c.text, node: id });
    else if (kind === "action.send_resource") out.push({ from: "bot", text: c.text, buttons: [`${c.button_label} ↗`], node: id });
    else if (kind === "action.request_follow") { out.push({ from: "bot", text: c.text, buttons: [`${c.follow_label} ↗`, c.verify_label], node: id }, { from: "user", text: c.verify_label }); handle = "verify"; }
    else if (kind === "action.wait_interaction") {
      const last = [...out].reverse().find((b) => b.from === "bot" && b.buttons?.length);
      out.push({ from: "user", text: c.accept_any_text ? "Their answer" : last?.buttons?.at(-1) ?? c.accept_keywords?.[0] ?? "…", node: id });
      handle = "interaction";
    } else if (kind === "action.show_buttons") {
      out.push({ from: "bot", text: c.text, buttons: c.buttons.map((b: any) => (b.type === "web_url" ? `${b.title} ↗` : b.title)), node: id });
      const first = c.buttons.find((b: any) => b.type !== "web_url");
      if (first) { out.push({ from: "user", text: first.title }); handle = `btn:${first.id}`; }
    } else if (kind === "action.verify_follower") {
      checks++;
      follow = scenario === "follower" || (scenario === "new" && checks > 1) ? "FOLLOWING" : scenario === "error" ? "UNKNOWN" : "NOT_FOLLOWING";
      out.push({ from: "note", text: { FOLLOWING: "Instagram confirms: following", NOT_FOLLOWING: "Instagram says: not following", UNKNOWN: "Instagram could not confirm the follow" }[follow], node: id });
      handle = follow.toLowerCase();
    } else if (kind.startsWith("condition.")) {
      const yes = kind === "condition.following" ? follow === "FOLLOWING" : kind === "condition.not_following" ? follow === "NOT_FOLLOWING" : kind === "condition.follow_unknown" ? follow === "UNKNOWN" : ["condition.window_open", "condition.keyword", "condition.media"].includes(kind);
      handle = String(yes);
    } else if (kind === "action.delay") out.push({ from: "note", text: `Waits ${c.seconds < 120 ? `${c.seconds} seconds` : `${Math.round(c.seconds / 60)} minutes`}`, node: id });
    else if (kind === "action.end") { path.push({ node: id, handle: null }); break; }
    const target = next(id, handle);
    path.push({ node: id, handle: target ? handle : null });
    node = target ? nodes.get(target) : undefined;
  }
  return { bubbles: out, path };
}

export const SCENARIOS: { value: Scenario; label: string }[] = [{ value: "new", label: "Follows later" }, { value: "follower", label: "Follower" }, { value: "never", label: "Never" }, { value: "error", label: "Check fails" }];
export const isGated = (graph: Graph) => graph.nodes.some((n) => n.type === "action.verify_follower");

export function ConversationPreview({ graph, username = "youraccount", onSelect, className, active }: { graph: Graph; username?: string; onSelect?: (node: string) => void; className?: string; active?: string }) {
  const [scenario, setScenario] = useState<Scenario>("new");
  const gated = isGated(graph);
  const bubbles = useMemo(() => walk(graph, gated ? scenario : "follower"), [graph, scenario, gated]);
  return (
    <div className={cn("space-y-3", className)}>
      {gated && <Segmented label="Person" value={scenario} onChange={setScenario} options={SCENARIOS} />}
      <div className="overflow-hidden rounded-2xl border border-line bg-bg">
        <div className="flex items-center gap-2.5 border-b border-line bg-card px-4 py-3 text-sm"><Avatar name={username} /><span className="font-medium">{username}</span></div>
        <div role="log" aria-label="Conversation preview" tabIndex={0} className="max-h-[34rem] space-y-2.5 overflow-y-auto p-4 text-sm">
          {bubbles.map((b, i) => <Bubbles key={`${scenario}${i}`} b={b} lit={!!active && b.node === active} onClick={onSelect && b.node ? () => onSelect(b.node!) : undefined} />)}
        </div>
      </div>
    </div>
  );
}

export const Avatar = ({ name, className = "size-7 text-xs" }: { name: string; className?: string }) => <span aria-hidden className={cn("grid shrink-0 place-items-center rounded-full border border-line-strong bg-raised font-semibold text-gold-ink", className)}>{name[0]?.toUpperCase()}</span>;

function Bubbles({ b, onClick, lit }: { b: Bubble; onClick?: () => void; lit: boolean }) {
  if (b.from === "note") return <p className="py-0.5 text-center text-xs text-faint">{b.text}</p>;
  if (b.from === "public") return <p className="rounded-lg border border-line px-3 py-2"><span className="text-faint">Comment: </span>{b.text}</p>;
  const mine = b.from === "user";
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className={cn("flex", mine ? "justify-end" : "justify-start")}>
      <div onClick={onClick} className={cn("max-w-[85%] overflow-hidden rounded-2xl transition-shadow", mine ? "rounded-br-md bg-bubble text-[#150d06]" : "rounded-bl-md bg-raised", lit && "ring-2 ring-gold", onClick && "cursor-pointer")}>
        <p className="whitespace-pre-wrap break-words px-3.5 py-2.5">{b.text || "Empty message"}</p>
        {b.buttons?.map((t, i) => <p key={i} className="border-t border-line-strong px-3.5 py-2 text-center font-medium text-gold-ink">{t}</p>)}
      </div>
    </motion.div>
  );
}
