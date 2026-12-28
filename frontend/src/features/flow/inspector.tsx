import { Plus, Trash2 } from "lucide-react";
import { MediaPicker } from "@/features/media-picker";
import { ResourceSelect } from "@/features/resource-select";
import { Button } from "@/components/ui/button";
import { Chips, Field, Input, Select, Switch, Textarea } from "@/components/ui/form";
import type { Issue } from "@/lib/types";
import { newId, type FlowNode } from "./model";
import { groupOf } from "./step-node";

const HELP: Record<string, string> = {
  "trigger.manual": "Starts only from the simulator. Useful while you build.", "trigger.postback": "Starts when someone taps a button that sends this payload, such as a persistent menu item.", "trigger.quick_reply": "Starts when someone taps a quick reply that sends this payload.",
  "trigger.story_reply": "Starts when someone replies to one of your stories.", "condition.following": "Yes only when Instagram confirmed the follow in this conversation.", "condition.not_following": "Yes only when Instagram answered that the person does not follow.",
  "condition.follow_unknown": "Yes when the follow was never checked, or Instagram could not answer.", "condition.window_open": "Yes while Instagram allows a normal message, 24 hours after the person last wrote or tapped.", "condition.previous_interaction": "Yes when this person had written or tapped before this conversation.",
  "condition.resource_sent": "Yes when this resource was already delivered to the person.", "action.private_reply": "The one DM Instagram allows in answer to a comment. It must be sent within 7 days.", "action.verify_follower": "Asks Instagram's API. “Could not check” is never treated as following.",
  "action.end": "Finishes the conversation.",
};
const MATCH = [["whole_word", "Whole word"], ["contains", "Contains"], ["exact", "Exact text"], ["starts_with", "Starts with"], ["any", "Any text"]].map(([value, label]) => ({ value, label }));

export function Inspector({ node, label, accountId, issues, onChange }: { node: FlowNode; label: string; accountId: string; issues: Issue[]; onChange: (config: Record<string, any>) => void }) {
  const c = node.data.config, k = node.data.kind;
  const set = (patch: Record<string, any>) => onChange({ ...c, ...patch });
  const text = (key: string, title: string, max = 640, hint?: string) => <Field label={title} hint={hint} count={[(c[key] ?? "").length, max]}>{max <= 100 ? <Input value={c[key] ?? ""} maxLength={max} onChange={(e) => set({ [key]: e.target.value })} /> : <Textarea value={c[key] ?? ""} onChange={(e) => set({ [key]: e.target.value })} />}</Field>;
  const number = (key: string, title: string, min: number, max: number, hint?: string) => <Field label={title} hint={hint}><Input type="number" min={min} max={max} value={c[key]} onChange={(e) => e.target.value !== "" && set({ [key]: Math.min(max, Math.max(min, Number(e.target.value))) })} /></Field>;
  const timeout = "timeout_hours" in c && number("timeout_hours", "Give up after (hours)", 1, 168, "Normal messages are only allowed for 24 hours after the last answer.");
  const keywords = "match" in c && <>
    <Field label="Match"><Select value={c.match} onChange={(v) => set({ match: v })} options={MATCH} /></Field>
    {c.match !== "any" && <Field label="Keywords"><Chips value={c.keywords} onChange={(v) => set({ keywords: v })} placeholder="Type a word and press Enter" /></Field>}
    <Field label="Excluded words"><Chips value={c.excluded} onChange={(v) => set({ excluded: v })} /></Field>
  </>;
  return (
    <div className="space-y-5 p-4">
      <div><p className="text-xs text-faint">{groupOf(k)}</p><h2 className="text-lg font-semibold">{label}</h2>{HELP[k] && <p className="mt-1 text-sm text-muted">{HELP[k]}</p>}</div>
      {issues.length > 0 && <ul className="space-y-1.5 text-sm">{issues.map((i) => <li key={i.message} className={i.level === "error" ? "text-bad-ink" : "text-warn"}>{i.message}</li>)}</ul>}

      {k === "trigger.comment" && <>
        <Field label="Where"><Select value={c.media_scope} onChange={(v) => set({ media_scope: v })} options={[{ value: "selected", label: "Selected Reels and posts" }, { value: "all", label: "Every Reel and post" }, { value: "future", label: "Only posts published from now on" }]} /></Field>
        <Switch label="Count replies to comments" checked={c.include_replies} onChange={(v) => set({ include_replies: v })} />
      </>}
      {k === "condition.keyword" && <Field label="Text to check"><Select value={c.source} onChange={(v) => set({ source: v })} options={[{ value: "trigger", label: "The first comment or message" }, { value: "last_reply", label: "The latest answer" }]} /></Field>}
      {keywords}
      {((k === "trigger.comment" && c.media_scope === "selected") || k === "condition.media") && <div className="[&_ul]:!grid-cols-3"><MediaPicker accountId={accountId} value={c.media_ids} onChange={(v) => set({ media_ids: v })} /></div>}
      {"payload" in c && text("payload", "Payload", 100)}
      {"tag" in c && text("tag", "Tag", 60)}

      {k === "action.public_reply" && <>
        <Switch label="Post this reply" checked={c.enabled} onChange={(v) => set({ enabled: v })} />
        <div className="space-y-2"><p className="text-sm font-medium">Variations</p>{c.variations.map((v: string, i: number) => <div key={i} className="flex gap-2"><Input aria-label={`Variation ${i + 1}`} value={v} maxLength={300} onChange={(e) => set({ variations: c.variations.map((x: string, j: number) => (j === i ? e.target.value : x)) })} /><Button variant="ghost" size="icon" aria-label={`Remove variation ${i + 1}`} onClick={() => set({ variations: c.variations.filter((_: string, j: number) => j !== i) })}><Trash2 /></Button></div>)}
          <Button size="sm" disabled={c.variations.length >= 20} onClick={() => set({ variations: [...c.variations, ""] })}><Plus />Add a variation</Button></div>
      </>}
      {k === "action.private_reply" && <>{text("text", "Message")}{text("button_label", "Button", 20)}{text("fallback_text", "Line shown if Instagram refuses the button", 300)}</>}
      {k === "action.send_message" && text("text", "Message", 1000)}
      {k === "action.request_follow" && <>{text("text", "Message")}{text("follow_label", "Follow button", 20)}{text("verify_label", "Check button", 20)}<Field label="Words that work instead of the button"><Chips value={c.accept_keywords} onChange={(v) => set({ accept_keywords: v })} /></Field></>}
      {k === "action.wait_interaction" && <><Switch label="Accept any text" hint="Otherwise only a tap or one of the words below continues." checked={c.accept_any_text} onChange={(v) => set({ accept_any_text: v })} />{!c.accept_any_text && <Field label="Accepted words"><Chips value={c.accept_keywords} onChange={(v) => set({ accept_keywords: v })} /></Field>}</>}
      {k === "action.verify_follower" && <>{number("max_attempts", "Most checks per person", 1, 50)}{number("cooldown_seconds", "Seconds between checks", 0, 3600)}{number("propagation_checks", "Quiet rechecks", 0, 5, "A new follow can take a moment to appear, so a “not following” answer is checked again.")}</>}
      {"resource_id" in c && <ResourceSelect value={c.resource_id} onChange={(v) => set({ resource_id: v })} />}
      {k === "action.send_resource" && <>{text("text", "Message")}{text("button_label", "Button", 20)}<Switch label="Require a confirmed follow" hint="Blocks the resource unless Instagram confirmed the follow, even if a path skips the check." checked={c.require_follow} onChange={(v) => set({ require_follow: v })} /></>}
      {k === "action.show_buttons" && <>{text("text", "Message")}
        <div className="space-y-3"><p className="text-sm font-medium">Buttons (up to 3)</p>{c.buttons.map((b: any, i: number) => {
          const edit = (patch: any) => set({ buttons: c.buttons.map((x: any, j: number) => (j === i ? { ...x, ...patch } : x)) });
          return (
            <div key={b.id} className="space-y-2 rounded-lg border border-line p-3">
              <div className="flex gap-2"><Input aria-label={`Button ${i + 1} label`} value={b.title} maxLength={20} onChange={(e) => edit({ title: e.target.value })} /><Button variant="ghost" size="icon" aria-label={`Remove button ${i + 1}`} onClick={() => set({ buttons: c.buttons.filter((_: any, j: number) => j !== i) })}><Trash2 /></Button></div>
              <Select aria-label={`Button ${i + 1} action`} value={b.type} onChange={(v) => edit({ type: v, url: v === "web_url" ? b.url ?? "https://" : null })} options={[{ value: "postback", label: "Continue the flow" }, { value: "web_url", label: "Open a link" }]} />
              {b.type === "web_url" && <Input aria-label={`Button ${i + 1} link`} type="url" value={b.url ?? ""} onChange={(e) => edit({ url: e.target.value })} />}
            </div>);
        })}<Button size="sm" disabled={c.buttons.length >= 3} onClick={() => set({ buttons: [...c.buttons, { id: newId(), type: "postback", title: "NEW BUTTON", url: null }] })}><Plus />Add a button</Button></div></>}
      {k === "action.update_contact" && <><Field label="Field name" hint="Small letters, numbers and underscores."><Input value={c.field} maxLength={40} onChange={(e) => set({ field: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })} /></Field>{text("value", "Value", 500, "Write {{last_reply}} to save the person's latest answer.")}</>}
      {k === "action.delay" && number("seconds", "Seconds", 1, 82800, "Up to 23 hours.")}
      {timeout}
    </div>
  );
}
