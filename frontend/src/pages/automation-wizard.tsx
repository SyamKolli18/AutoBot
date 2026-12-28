import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FlaskConical, Plus, Rocket, Save, Trash2, Workflow } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Controller, useForm, useWatch, type Control, type FieldPath } from "react-hook-form";
import { Link, Navigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, ErrorState, Notice, PageHeader, SkeletonRows, Status } from "@/components/ui/display";
import { Chips, Field, Input, Select, Switch, Textarea } from "@/components/ui/form";
import { usePublish, useTest } from "@/features/automation-actions";
import { MediaPicker } from "@/features/media-picker";
import { ConversationPreview } from "@/features/preview";
import { ResourceSelect } from "@/features/resource-select";
import { api } from "@/lib/api";
import { useUnsaved } from "@/lib/unsaved";
import { useSession } from "@/lib/session";
import type { AccountsResponse, Automation, Graph, Wizard } from "@/lib/types";
import { plural } from "@/lib/utils";

type Form = { name: string; priority: number; cooldown: number; w: Wizard };
const MATCH = [["whole_word", "Whole word"], ["contains", "Contains"], ["exact", "Exact text"], ["starts_with", "Starts with"], ["any", "Any text"]].map(([value, label]) => ({ value, label }));

/** Client copy of the wizard's flow, only used to draw the live preview. The server builds the real one. */
export function previewGraph(w: Wizard): Graph {
  const nodes: Graph["nodes"] = [], edges: Graph["edges"] = [];
  const add = (id: string, type: string, config: Record<string, any> = {}) => nodes.push({ id, type, config, position: { x: 0, y: 0 } });
  const link = (source: string, target: string, sourceHandle = "out") => edges.push({ source, target, sourceHandle });
  let last = "t", handle = "out";
  add("t", { comment: "trigger.comment", dm: "trigger.dm_keyword", story: "trigger.story_reply" }[w.trigger], { match: w.match, keywords: w.keywords });
  if (w.trigger === "comment") {
    add("o", "action.private_reply", { text: w.opening_text, button_label: w.opening_button }); link("t", "o");
    add("p", "action.public_reply", { enabled: w.public_reply_enabled, variations: w.public_replies }); link("o", "p");
    add("w", "action.wait_interaction", { accept_keywords: w.opening_keywords }); link("p", "w");
    last = "w"; handle = "interaction";
  }
  if (w.collect_lead) {
    add("c", "action.show_buttons", { text: w.lead_consent_text, buttons: [{ id: "yes", type: "postback", title: "YES, I AGREE" }, { id: "no", type: "postback", title: "NO THANKS" }] }); link(last, "c", handle);
    add("q", "action.send_message", { text: w.lead_prompt_text }); link("c", "q", "btn:yes");
    add("a", "action.wait_interaction", { accept_any_text: true }); link("q", "a");
    last = "a"; handle = "interaction";
  }
  add("r", "action.send_resource", { text: w.resource_text, button_label: w.resource_button });
  if (w.require_follow) {
    add("v", "action.verify_follower"); link(last, "v", handle);
    add("f", "action.request_follow", { text: w.follow_text, follow_label: w.follow_button, verify_label: w.verify_button });
    add("v2", "action.verify_follower");
    add("f2", "action.request_follow", { text: w.retry_text, follow_label: w.follow_button, verify_label: w.retry_button });
    add("u", "action.show_buttons", { text: w.unknown_text, buttons: [{ id: "retry", type: "postback", title: w.unknown_button }] });
    link("v", "r", "following"); link("v", "f", "not_following"); link("v", "u", "unknown"); link("f", "v2", "verify"); link("v2", "r", "following"); link("v2", "f2", "not_following"); link("v2", "u", "unknown"); link("f2", "v2", "verify"); link("u", "v", "btn:retry");
  } else link(last, "r", handle);
  return { nodes, edges };
}

function Text({ control, name, label, max, buttons, hint }: { control: Control<Form>; name: FieldPath<Form>; label: string; max?: number; buttons?: boolean; hint?: string }) {
  const limit = max ?? (buttons === false ? 1000 : 640);
  return <Controller control={control} name={name} render={({ field, fieldState }) => (
    <Field label={label} hint={hint} error={fieldState.error?.message} count={[String(field.value).length, limit]}>{limit <= 100 ? <Input {...field} value={String(field.value)} maxLength={limit} /> : <Textarea {...field} value={String(field.value)} />}</Field>)}
    rules={{ validate: (v) => (!String(v).trim() ? "This cannot be empty" : String(v).length > limit ? `Use up to ${limit} characters` : true) }} />;
}

const Section = ({ id, title, text, children }: { id: string; title: string; text?: string; children: React.ReactNode }) => (
  <Card id={id} className="scroll-mt-4 space-y-5 p-5 sm:p-6"><div><h2 className="text-lg font-semibold">{title}</h2>{text && <p className="text-sm text-muted">{text}</p>}</div>{children}</Card>
);

export function WizardPage() {
  const { id } = useParams();
  const { env } = useSession();
  const q = useQuery({ queryKey: ["automation", env, id], queryFn: () => api<Automation>(`/automations/${id}`), staleTime: Infinity, refetchOnWindowFocus: false });
  if (q.error) return <ErrorState error={q.error} retry={q.refetch} />;
  if (!q.data) return <SkeletonRows className="h-40" rows={3} />;
  if (!q.data.wizard) return <Navigate to={`/automations/${id}/flow`} replace />;
  return <Editor key={q.data.id} initial={q.data} />;
}

function Editor({ initial }: { initial: Automation }) {
  const { env } = useSession();
  const qc = useQueryClient();
  const [a, setA] = useState(initial);
  const revision = useRef(initial.revision);
  const f = useForm<Form>({ defaultValues: { name: a.name, priority: a.priority, cooldown: a.settings.cooldown_minutes ?? 5, w: a.wizard! }, mode: "onBlur" });
  const { control, register, formState } = f;
  const w = useWatch({ control, name: "w" }) as Wizard;
  const accounts = useQuery({ queryKey: ["accounts", env], queryFn: () => api<AccountsResponse>("/accounts") });
  const account = accounts.data?.items.find((x) => x.id === a.account_id);
  const graph = useMemo(() => previewGraph(w), [w]);
  const [busy, setBusy] = useState("");
  const dirty = formState.isDirty;
  useUnsaved(dirty);

  const save = async () => {
    const v = f.getValues();
    const saved = await api<Automation>(`/automations/${a.id}`, { method: "PATCH", body: { revision: revision.current, name: v.name.trim() || a.name, priority: Number(v.priority) || 100, settings: { cooldown_minutes: Number(v.cooldown) || 0 }, wizard: v.w } });
    revision.current = saved.revision;
    f.reset(v);
    setA((old) => ({ ...old, ...saved, has_unpublished_changes: true }));
    void qc.invalidateQueries({ queryKey: ["automations"] });
    return saved;
  };
  const publish = usePublish((p) => { revision.current = p.revision; setA((old) => ({ ...old, ...p })); });
  const test = useTest();
  const run = (what: "save" | "test" | "publish") => async () => {
    if (what !== "save" && !(await f.trigger())) return toast.error("Fix the marked fields first.");
    setBusy(what);
    try {
      const saved = await save();
      if (what === "save") return void toast.success("Draft saved.");
      const errors = saved.issues?.filter((i) => i.level === "error") ?? [];
      if (errors.length) return void toast.error(errors[0].message);
      await (what === "test" ? test : publish).mutateAsync(a.id).catch(() => {});
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(""); }
  };
  const issues = !dirty ? a.issues ?? [] : [];
  const set = (name: FieldPath<Form>, value: any) => f.setValue(name, value, { shouldDirty: true });
  const steps = [["trigger", "Trigger"], ...(w.trigger === "comment" ? [["replies", "Replies"]] : []), ["follow", "Follow check"], ["resource", "Resource"], ["rules", "Rules"]];

  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); void run("save")(); }}>
      <PageHeader title={a.name} description={<span className="flex flex-wrap items-center gap-2"><Status value={a.status} />{account && <span>@{account.username}</span>}{dirty ? <span className="text-warn">Unsaved changes</span> : a.status === "active" && a.has_unpublished_changes ? <span className="text-warn">The live version is older than this draft</span> : null}</span>}>
        <Button asChild variant="ghost"><Link to={`/automations/${a.id}/flow`}><Workflow />Flow builder</Link></Button>
        <Button type="submit" loading={busy === "save"} disabled={!dirty}><Save />Save draft</Button>
        <Button onClick={run("test")} loading={busy === "test"}><FlaskConical />Test</Button>
        <Button variant="primary" onClick={run("publish")} loading={busy === "publish"}><Rocket />{a.status === "active" ? "Publish changes" : "Publish"}</Button>
      </PageHeader>
      <nav aria-label="Sections" className="mb-5 flex gap-1 overflow-x-auto text-sm">{steps.map(([k, label]) => <a key={k} href={`#${k}`} className="whitespace-nowrap rounded-lg px-3 py-2 text-muted hover:bg-raised hover:text-text">{label}</a>)}</nav>
      {issues.some((i) => i.level === "error") && <div className="mb-5"><Notice tone="warn" title="Before you can publish"><ul className="list-disc pl-4">{issues.filter((i) => i.level === "error").map((i) => <li key={i.message}>{i.message}</li>)}</ul></Notice></div>}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_23rem]">
        <div className="min-w-0 space-y-6">
          <Section id="trigger" title="What starts it">
            <Controller control={control} name="w.trigger" render={({ field }) => <Field label="Trigger"><Select value={field.value} onChange={field.onChange} options={[{ value: "comment", label: "Someone comments" }, { value: "dm", label: "Someone sends a DM" }, { value: "story", label: "Someone replies to a story" }]} /></Field>} />
            {w.trigger === "comment" && <>
              <Controller control={control} name="w.media_scope" render={({ field }) => <Field label="Where"><Select value={field.value} onChange={field.onChange} options={[{ value: "selected", label: "Selected Reels and posts" }, { value: "all", label: "Every Reel and post" }, { value: "future", label: "Only posts published from now on" }]} /></Field>} />
              {w.media_scope === "selected" && <MediaPicker accountId={a.account_id} value={w.media_ids} onChange={(v) => set("w.media_ids", v)} />}
            </>}
            <div className="grid gap-5 sm:grid-cols-[1fr_12rem]">
              {w.match !== "any" ? <Controller control={control} name="w.keywords" rules={{ validate: (v) => (v as string[]).length > 0 || "Add at least one keyword" }} render={({ field, fieldState }) => <Field label="Keywords" error={fieldState.error?.message} hint="English, Telugu and emoji work. Capital letters do not matter."><Chips value={field.value as string[]} onChange={field.onChange} placeholder="Type a word and press Enter" /></Field>} /> : <p className="self-center text-sm text-muted">Every message counts, except the ones with an excluded word.</p>}
              <Controller control={control} name="w.match" render={({ field }) => <Field label="Match"><Select value={field.value} onChange={field.onChange} options={MATCH} /></Field>} />
            </div>
            <Controller control={control} name="w.excluded" render={({ field }) => <Field label="Excluded words" hint="Optional. A message with one of these is ignored."><Chips value={field.value} onChange={field.onChange} /></Field>} />
          </Section>

          {w.trigger === "comment" && <Section id="replies" title="Replies to the comment" text="The DM goes first. The public reply is only posted after Instagram accepted the DM.">
            <Text control={control} name="w.opening_text" label="Opening DM" />
            <div className="grid gap-5 sm:grid-cols-2">
              <Text control={control} name="w.opening_button" label="Button" max={20} />
              <Text control={control} name="w.opening_fallback" label="Line shown if Instagram refuses the button" max={300} />
            </div>
            <Controller control={control} name="w.opening_keywords" render={({ field }) => <Field label="Words that work instead of the button"><Chips value={field.value} onChange={field.onChange} /></Field>} />
            <Controller control={control} name="w.public_reply_enabled" render={({ field }) => <Switch checked={field.value} onChange={field.onChange} label="Reply in public too" hint="One of these is picked at random each time." />} />
            {w.public_reply_enabled && <div className="space-y-2">
              {w.public_replies.map((r, i) => <div key={i} className="flex gap-2"><Input aria-label={`Public reply ${i + 1}`} value={r} maxLength={300} onChange={(e) => set("w.public_replies", w.public_replies.map((x, j) => (j === i ? e.target.value : x)))} /><Button variant="ghost" size="icon" aria-label={`Remove public reply ${i + 1}`} disabled={w.public_replies.length < 2} onClick={() => set("w.public_replies", w.public_replies.filter((_, j) => j !== i))}><Trash2 /></Button></div>)}
              <Button size="sm" onClick={() => set("w.public_replies", [...w.public_replies, ""])} disabled={w.public_replies.length >= 20}><Plus />Add a variation</Button>
            </div>}
          </Section>}

          <Section id="follow" title="Follow check" text="Asks Instagram whether the person really follows you. A tap or a claim is never enough.">
            <Controller control={control} name="w.require_follow" render={({ field }) => <Switch checked={field.value} onChange={field.onChange} label="Require a follow before sending" hint="People who already follow you are not asked again." />} />
            {w.require_follow && <>
              <Text control={control} name="w.follow_text" label="Message to people who do not follow yet" />
              <div className="grid gap-5 sm:grid-cols-2"><Text control={control} name="w.follow_button" label="Follow button" max={20} /><Text control={control} name="w.verify_button" label="Check button" max={20} /></div>
              <Text control={control} name="w.retry_text" label="Still not following" />
              <Text control={control} name="w.retry_button" label="Check again button" max={20} />
              <Text control={control} name="w.unknown_text" label="Instagram could not answer" hint="The resource stays locked in this case." />
              <div className="grid gap-5 sm:grid-cols-2"><Text control={control} name="w.unknown_button" label="Try again button" max={20} /><Field label="Most checks per person" hint="1 to 50"><Input type="number" min={1} max={50} {...register("w.max_verify_attempts", { valueAsNumber: true, min: 1, max: 50 })} /></Field></div>
            </>}
          </Section>

          <Section id="resource" title="What they receive">
            <Controller control={control} name="w.resource_id" rules={{ required: "Choose a resource" }} render={({ field, fieldState }) => <ResourceSelect value={field.value} onChange={field.onChange} error={fieldState.error?.message} />} />
            <Text control={control} name="w.resource_text" label="Message" />
            <Text control={control} name="w.resource_button" label="Button" max={20} />
            <Controller control={control} name="w.collect_lead" render={({ field }) => <Switch checked={field.value} onChange={field.onChange} label="Ask for an email address first" hint="Only saved when the person agrees." />} />
            {w.collect_lead && <><Text control={control} name="w.lead_consent_text" label="Consent question" /><Text control={control} name="w.lead_prompt_text" label="Request for the address" buttons={false} /></>}
          </Section>

          <Section id="rules" title="Name and rules">
            <Field label="Name"><Input maxLength={160} {...register("name", { required: true })} /></Field>
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="Priority" hint="When two automations match, the lower number wins."><Input type="number" min={1} max={1000} {...register("priority", { valueAsNumber: true })} /></Field>
              <Field label="Cooldown in minutes" hint="Ignores repeat comments by the same person."><Input type="number" min={0} max={10080} {...register("cooldown", { valueAsNumber: true })} /></Field>
            </div>
          </Section>
        </div>
        <aside className="lg:sticky lg:top-0 lg:h-fit"><h2 className="mb-3 font-semibold">Conversation preview</h2><ConversationPreview graph={graph} username={account?.username} />
          {!!a.open_conversations && <p className="mt-3 text-sm text-muted">{plural(a.open_conversations, "conversation")} in progress. They finish on the version they started with.</p>}</aside>
      </div>

    </form>
  );
}
