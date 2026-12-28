import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Background, BackgroundVariant, Controls, MiniMap, ReactFlow, ReactFlowProvider, useReactFlow, type Connection, type Edge, type EdgeChangeset, type NodeChangeset } from "@xyflow/react";
import { ArrowLeft, ClipboardPaste, Copy, CopyPlus, Download, Ellipsis, FlaskConical, CircleStop, FolderInput, History, LayoutTemplate, Pause, PencilLine, Play, Plus, Redo2, Rocket, Route, Save, Trash2, Undo2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { useTheme } from "@/lib/prefs";
import { Button } from "@/components/ui/button";
import { Badge, ErrorState, Segmented, SkeletonRows, Status } from "@/components/ui/display";
import { Input } from "@/components/ui/form";
import { Drawer, Menu, Tip, useConfirm } from "@/components/ui/overlay";
import { usePublish, useTest } from "@/features/automation-actions";
import { ConversationPreview, isGated, SCENARIOS, trace, type Hop, type Scenario } from "@/features/preview";
import { api, ApiError, download } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { AccountsResponse, Automation, Catalog, Issue } from "@/lib/types";
import { useUnsaved } from "@/lib/unsaved";
import { cn, plural, when } from "@/lib/utils";
import { Inspector } from "./inspector";
import { autoLayout, connect, copy, duplicate, handlesOf, hasClip, logicOf, newId, paste, prune, removeSelected, toFlow, toGraph, type FlowNode, type Snapshot } from "./model";
import { edgeTypes, RunContext, usePlayer } from "./run";
import { CatalogContext, groupOf, iconOf, StepNode } from "./step-node";

const nodeTypes = { step: StepNode };
type Panel = "settings" | "preview" | "problems";

export function FlowBuilder() {
  const { id } = useParams();
  const { env } = useSession();
  const automation = useQuery({ queryKey: ["automation", env, id], queryFn: () => api<Automation>(`/automations/${id}`), staleTime: 0, gcTime: 0, refetchOnWindowFocus: false });
  const catalog = useQuery({ queryKey: ["catalog"], queryFn: () => api<Catalog>("/automation-catalog"), staleTime: Infinity });
  if (automation.error || catalog.error) return <div className="p-6"><ErrorState error={automation.error ?? catalog.error} retry={() => { void automation.refetch(); void catalog.refetch(); }} /></div>;
  if (!automation.data || !catalog.data) return <div className="p-6"><SkeletonRows /></div>;
  return <CatalogContext.Provider value={catalog.data}><ReactFlowProvider><Canvas key={id} initial={automation.data} catalog={catalog.data} /></ReactFlowProvider></CatalogContext.Provider>;
}

function useWide() {
  const query = "(min-width: 1024px)";
  const [wide, setWide] = useState(() => matchMedia(query).matches);
  useEffect(() => { const m = matchMedia(query), h = () => setWide(m.matches); m.addEventListener("change", h); return () => m.removeEventListener("change", h); }, []);
  return wide;
}

function Canvas({ initial, catalog }: { initial: Automation; catalog: Catalog }) {
  const { env } = useSession();
  const { light } = useTheme();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const flow = useReactFlow<FlowNode, Edge>();
  const wide = useWide();
  const [a, setA] = useState(initial);
  const revision = useRef(initial.revision);
  const [name, setName] = useState(initial.name);
  const [s, setS] = useState<Snapshot>(() => toFlow(initial.graph));
  const now = useRef(s);
  now.current = s;
  const past = useRef<Snapshot[]>([]);
  const future = useRef<Snapshot[]>([]);
  const lastEdit = useRef({ key: "", at: 0 });
  const [saved, setSaved] = useState(() => ({ graph: JSON.stringify(toGraph(toFlow(initial.graph))), logic: logicOf(initial.graph), name: initial.name }));
  const [issues, setIssues] = useState<Issue[]>(initial.issues ?? []);
  const [panel, setPanel] = useState<Panel>("settings");
  const [drawer, setDrawer] = useState<"" | "add" | "panel" | "versions">("");
  const [busy, setBusy] = useState("");

  const graph = useMemo(() => toGraph(s), [s]);
  const serial = useMemo(() => JSON.stringify(graph), [graph]);
  const dirty = serial !== saved.graph || name !== saved.name;
  useUnsaved(dirty);
  const selected = s.nodes.filter((n) => n.selected);
  const anySelected = selected.length > 0 || s.edges.some((e) => e.selected);
  const focus = selected.length === 1 ? selected[0] : null;
  const spec = (kind: string) => catalog.nodes.find((n) => n.type === kind);
  const accounts = useQuery({ queryKey: ["accounts", env], queryFn: () => api<AccountsResponse>("/accounts") });
  const account = accounts.data?.items.find((x) => x.id === a.account_id);

  // ---- history: remember the state before a change. Typing in one field counts as a single change,
  // and so does deleting a step together with its connections.
  const remember = useCallback((key = "") => {
    const at = Date.now();
    if (key && lastEdit.current.key === key && at - lastEdit.current.at < 1200) { lastEdit.current.at = at; return; }
    lastEdit.current = { key, at };
    past.current = [...past.current.slice(-99), now.current];
    future.current = [];
  }, []);
  const change = useCallback((fn: (s: Snapshot) => Snapshot, key?: string) => { remember(key); setS(fn); }, [remember]);
  const travel = useCallback((from: typeof past, to: typeof past) => {
    const target = from.current.at(-1);
    if (!target) return;
    from.current = from.current.slice(0, -1);
    to.current = [...to.current, now.current];
    lastEdit.current = { key: "", at: 0 };
    setS(target);
  }, []);
  const undo = useCallback(() => travel(past, future), [travel]);
  const redo = useCallback(() => travel(future, past), [travel]);

  // React Flow reports the lines and the steps of one deletion right after each other, in the same tick.
  const removing = useCallback(() => {
    remember("remove");
    setTimeout(() => { if (lastEdit.current.key === "remove") lastEdit.current.key = ""; });
  }, [remember]);
  const onNodesChange = useCallback((changes: NodeChangeset<FlowNode>) => {
    if (changes.applyTo(now.current.nodes).length < now.current.nodes.length) removing();
    setS((x) => ({ ...x, nodes: changes.applyTo(x.nodes) }));
  }, [removing]);
  const onEdgesChange = useCallback((changes: EdgeChangeset<Edge>) => {
    if (changes.applyTo(now.current.edges).length < now.current.edges.length) removing();
    setS((x) => ({ ...x, edges: changes.applyTo(x.edges) }));
  }, [removing]);
  const onConnect = useCallback((c: Connection) => change((x) => ({ ...x, edges: connect(x.edges, c.source, c.sourceHandle ?? "out", c.target) })), [change]);
  const valid = useCallback((c: Connection | Edge) => c.source !== c.target && !now.current.nodes.find((n) => n.id === c.target)?.data.kind.startsWith("trigger."), []);

  const add = (kind: string, at?: { x: number; y: number }) => {
    const box = document.querySelector(".react-flow")!.getBoundingClientRect();
    const position = at ?? flow.screenToFlowPosition({ x: box.left + box.width / 2 - 120 + Math.random() * 40, y: box.top + box.height / 3 + Math.random() * 40 });
    const node: FlowNode = { id: newId(), type: "step", position, selected: true, data: { kind, config: structuredClone(spec(kind)!.defaults) } };
    change((x) => ({ nodes: [...x.nodes.map((n) => ({ ...n, selected: false })), node], edges: x.edges }));
    setPanel("settings");
    setDrawer("");
  };
  const configure = (id: string, config: Record<string, any>) => change((x) => {
    const nodes = x.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, config } } : n));
    const kind = x.nodes.find((n) => n.id === id)!.data.kind;
    return { nodes, edges: prune(x.edges, id, handlesOf(kind, config, spec(kind)?.handles ?? [])) };
  }, `config:${id}`);
  const show = (id: string) => {
    setS((x) => ({ ...x, nodes: x.nodes.map((n) => ({ ...n, selected: n.id === id })) }));
    setPanel("settings");
    void flow.fitView({ nodes: [{ id }], duration: 250, maxZoom: 1 });
  };
  // Long flows start readable at their trigger instead of shrunk to fit.
  const frame = async () => {
    await flow.fitView({ maxZoom: 1, padding: 0.12 });
    const start = now.current.nodes.find((n) => n.data.kind.startsWith("trigger."));
    const box = document.querySelector(".react-flow")?.getBoundingClientRect();
    if (start && box && flow.getZoom() < 0.55) await flow.setViewport({ x: 24 - start.position.x * 0.8, y: box.height * 0.38 - start.position.y * 0.8, zoom: 0.8 });
  };
  const actions = {
    copy: () => { const n = copy(now.current); if (n) toast.success(`${plural(n, "step")} copied.`); },
    paste: () => hasClip() && change((x) => paste(x)), duplicate: () => change(duplicate), remove: () => change(removeSelected),
    layout: () => { change((x) => autoLayout(x)); setTimeout(() => void frame(), 30); },
  };

  // ---- validation runs on the server, with the same rules that guard publishing
  useEffect(() => {
    let current = true; // a slow answer about an older version must not replace a newer one
    const show = (found: Issue[]) => { if (current) setIssues(found); };
    const t = setTimeout(async () => {
      try { show((await api<{ issues: Issue[] }>("/automations/validate", { body: { graph: JSON.parse(serial) } })).issues); }
      catch (e) { if (e instanceof ApiError && e.status === 422) show([{ level: "error", message: e.message, node: null }]); }
    }, 450);
    return () => { current = false; clearTimeout(t); };
  }, [serial]);
  const nodes = useMemo(() => s.nodes.map((n) => {
    const own = issues.filter((i) => i.node === n.id);
    const issue = own.some((i) => i.level === "error") ? "error" as const : own.length ? "warning" as const : undefined;
    return issue === n.data.issue ? n : { ...n, data: { ...n.data, issue } };
  }), [s.nodes, issues]);
  const errors = issues.filter((i) => i.level === "error");

  // ---- playing a path: either the draft with an imagined person, or a conversation that really happened
  const player = usePlayer(s.nodes.map((n) => n.id));
  const { play: playPath, stop: stopRun } = player;
  const [params, setParams] = useSearchParams();
  const runId = params.get("run");
  const real = useQuery({ queryKey: ["run", env, runId], queryFn: () => api<{ status: string; steps: { node_key: string; result: string | null }[] }>(`/activity/executions/${runId}`), enabled: !!runId, staleTime: Infinity });
  useEffect(() => {
    if (!real.data) return;
    const { nodes, edges } = now.current, known = new Set(nodes.map((n) => n.id)), path: Hop[] = [];
    for (const x of real.data.steps) if (known.has(x.node_key) && path.at(-1)?.node !== x.node_key) path.push({ node: x.node_key, handle: null });
    path.forEach((h, i) => { h.handle = edges.find((e) => e.source === h.node && e.target === path[i + 1]?.node)?.sourceHandle ?? null; });
    if (path.length) playPath(path); else toast.info("This conversation ran on another version of the flow.");
  }, [real.data, playPath]);
  const endRun = () => { stopRun(); if (runId) setParams({}, { replace: true }); };
  // A whole flow can be too small to read, so the view travels with the signal and shows everything at the end.
  useEffect(() => {
    if (!player.playing) return;
    void flow.fitView(player.finished || !player.node ? { maxZoom: 1, padding: 0.1, duration: 500 } : { nodes: [{ id: player.node }], minZoom: 0.8, maxZoom: 0.8, duration: 450 });
  }, [flow, player.playing, player.finished, player.node]);
  const playDraft = (scenario: Scenario) => { if (runId) setParams({}, { replace: true }); playPath(trace(graph, scenario).path); };

  // ---- saving
  const adopt = (x: Automation) => { revision.current = x.revision; setA((old) => ({ ...old, ...x })); };
  const save = async (): Promise<Automation | null> => {
    if (a.has_wizard && logicOf(graph) !== saved.logic && !(await confirm({ title: "Edit this as a flow from now on?", body: "The guided editor can no longer show this automation after you change its steps here. Nothing else is lost.", confirm: "Save as a flow" }))) return null;
    const x = await api<Automation>(`/automations/${a.id}`, { method: "PATCH", body: { revision: revision.current, name: name.trim() || a.name, graph } });
    adopt({ ...x, has_unpublished_changes: true });
    setName(x.name);
    setIssues(x.issues ?? []);
    setSaved({ graph: serial, logic: logicOf(graph), name: x.name });
    void qc.invalidateQueries({ queryKey: ["automations"] });
    return x;
  };
  const publish = usePublish((x) => adopt({ ...x, has_unpublished_changes: false }));
  const test = useTest();
  const run = async (what: "save" | "publish" | "test") => {
    setBusy(what);
    try {
      const x = dirty ? await save() : a;
      if (!x) return;
      if (what === "save") return void toast.success("Draft saved.");
      if (errors.length) { setPanel("problems"); if (!wide) setDrawer("panel"); return void toast.error("Fix the problems first."); }
      await (what === "publish" ? publish : test).mutateAsync(a.id).catch(() => {});
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(""); }
  };
  const status = useMutation({
    mutationFn: (action: "pause" | "resume") => api<Automation>(`/automations/${a.id}/${action}`, { method: "POST" }),
    onSuccess: (x) => { adopt(x); void qc.invalidateQueries({ queryKey: ["automations"] }); }, onError: (e) => toast.error(e.message),
  });
  const file = useRef<HTMLInputElement>(null);
  const importGraph = async (f?: File) => {
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (data?.format !== "victorflow.automation" || !data.graph) throw new Error("This file is not an AutoBot automation.");
      const checked = await api<{ issues: Issue[] }>("/automations/validate", { body: { graph: data.graph } });
      change(() => toFlow(data.graph));
      setIssues(checked.issues);
      setTimeout(() => void flow.fitView({ maxZoom: 1 }), 50);
      toast.success("Imported. Undo brings the previous flow back.");
    } catch (e) { toast.error(e instanceof SyntaxError ? "This file is not valid JSON." : (e as Error).message); }
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const el = e.target as HTMLElement;
    if (!(e.ctrlKey || e.metaKey) || el.closest("input, textarea, [contenteditable], [role=dialog], [role=alertdialog]")) return;
    const key = e.key.toLowerCase();
    if (key === "c" && window.getSelection()?.toString()) return;
    const action = { z: e.shiftKey ? redo : undo, y: redo, c: actions.copy, v: actions.paste, d: actions.duplicate, s: () => void run("save") }[key];
    if (action) { e.preventDefault(); action(); }
  };
  useEffect(() => { const h = (e: KeyboardEvent) => keys.current(e); window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, []);

  const drop = (e: DragEvent) => { const kind = e.dataTransfer.getData("application/victorflow"); if (kind && spec(kind)) { e.preventDefault(); add(kind, flow.screenToFlowPosition({ x: e.clientX - 120, y: e.clientY - 20 })); } };

  const side = (
    <div className="flex h-full flex-col">
      <div className="border-b border-line p-3"><Segmented label="Panel" value={panel} onChange={setPanel} options={[{ value: "settings", label: "Step" }, { value: "preview", label: "Preview" }, { value: "problems", label: issues.length ? `Problems (${issues.length})` : "Problems" }]} /></div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {panel === "preview" ? <ConversationPreview className="p-4" graph={graph} active={player.node} username={account?.username} onSelect={show} />
          : panel === "problems" ? (issues.length ? <ul className="divide-y divide-line">{issues.map((i, n) => <li key={n}><button type="button" disabled={!i.node} onClick={() => i.node && show(i.node)} className="w-full space-y-1 p-4 text-left text-sm hover:bg-raised"><Badge tone={i.level === "error" ? "bad" : "warn"}>{i.level === "error" ? "Must fix" : "Check"}</Badge><p>{i.message}</p></button></li>)}</ul> : <p className="p-4 text-sm text-muted">No problems. This flow can be published.</p>)
            : focus ? <Inspector key={focus.id} node={focus} label={spec(focus.data.kind)?.label ?? focus.data.kind} accountId={a.account_id} issues={issues.filter((i) => i.node === focus.id)} onChange={(c) => configure(focus.id, c)} />
              : <p className="p-4 text-sm text-muted">{selected.length > 1 ? `${selected.length} steps selected.` : "Select a step to change its settings. Drag from a dot on its right side to connect it to the next step."}</p>}
      </div>
    </div>
  );
  const palette = <Palette catalog={catalog} onAdd={add} />;
  const tool = (label: string, icon: React.ReactNode, onClick: () => void, disabled = false) => <Tip text={label}><Button variant="ghost" size="iconSm" aria-label={label} onClick={onClick} disabled={disabled}>{icon}</Button></Tip>;

  return (
    <RunContext.Provider value={player.run}><div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-sidebar px-3 py-2">
        <Button asChild variant="ghost" size="iconSm"><Link to="/automations" aria-label="Back to automations"><ArrowLeft /></Link></Button>
        <Input aria-label="Automation name" value={name} maxLength={160} onChange={(e) => setName(e.target.value)} className="h-9 w-44 border-transparent bg-transparent font-medium hover:border-line-strong sm:w-64" />
        <Status value={a.status} />
        <span className="text-xs text-warn">{dirty ? "Unsaved" : a.status === "active" && a.has_unpublished_changes ? "Live version is older" : ""}</span>
        <div className="flex-1" />
        <div className="flex items-center gap-1.5 max-sm:[&_button:not([aria-label])_svg]:hidden">
          {a.status === "active" && <Button size="sm" onClick={() => status.mutate("pause")} loading={status.isPending}><Pause />Pause</Button>}
          {a.status === "paused" && <Button size="sm" onClick={() => status.mutate("resume")} loading={status.isPending}><Play />Resume</Button>}
          <Button size="sm" onClick={() => void run("save")} disabled={!dirty} loading={busy === "save"}><Save />Save<span className="hidden xl:inline"> draft</span></Button>
          <Button size="sm" onClick={() => void run("test")} loading={busy === "test"}><FlaskConical />Test</Button>
          <Button size="sm" variant="primary" onClick={() => void run("publish")} loading={busy === "publish"}><Rocket />Publish</Button>
          <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => { void importGraph(e.target.files?.[0]); e.target.value = ""; }} />
          <Menu trigger={<Button variant="ghost" size="iconSm" aria-label="More flow actions"><Ellipsis /></Button>} items={[
            ...(a.has_wizard ? [{ label: "Open guided editor", icon: <PencilLine />, onSelect: () => navigate(`/automations/${a.id}`) }] : []),
            { label: "Version history", icon: <History />, onSelect: () => setDrawer("versions") },
            { label: "Duplicate automation", icon: <CopyPlus />, onSelect: async () => { try { const x = await api<Automation>(`/automations/${a.id}/duplicate`, { method: "POST" }); toast.success("A draft copy was created."); navigate(`/automations/${x.id}/flow`); } catch (e) { toast.error((e as Error).message); } } },
            { label: "Export as JSON", icon: <Download />, onSelect: async () => { try { download(`${a.name.replace(/[^\w-]+/g, "-")}.json`, { ...(await api(`/automations/${a.id}/export`)), name, graph, ...(logicOf(graph) !== saved.logic ? { wizard: null } : {}) }); } catch (e) { toast.error((e as Error).message); } } },
            { label: "Replace from JSON", icon: <FolderInput />, onSelect: () => file.current?.click() }]} />
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        {wide && <aside className="w-56 shrink-0 overflow-y-auto border-r border-line bg-sidebar">{palette}</aside>}
        <div className="relative min-w-0 flex-1" onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; }} onDrop={drop} data-testid="canvas">
          <ReactFlow<FlowNode, Edge> nodes={nodes} edges={s.edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect} isValidConnection={valid}
            onReconnect={(old, c) => change((x) => ({ ...x, edges: connect(x.edges.filter((e) => e.id !== old.id), c.source, c.sourceHandle ?? "out", c.target) }))}
            onNodeDragStart={() => remember()} onNodeClick={() => { setPanel("settings"); if (!wide) setDrawer("panel"); }}
            defaultEdgeOptions={{ type: "signal", interactionWidth: 24 }} deleteKeyCode={["Delete", "Backspace"]} multiSelectionKeyCode={["Shift", "Control", "Meta"]} forceColorMode={light ? "light" : "dark"} onInit={() => setTimeout(frame, 30)} fitViewOptions={{ maxZoom: 1, padding: 0.15 }} minZoom={0.15} maxZoom={1.75} snapToGrid snapGrid={[10, 10]}>
            <Background variant={BackgroundVariant.Dots} gap={20} size={1.4} color="var(--line-strong)" />
            <Controls showInteractive={false} position="bottom-left" />
            {wide && <MiniMap pannable zoomable position="bottom-right" nodeColor={(n) => ((n as FlowNode).data.kind.startsWith("trigger.") ? "var(--copper)" : "var(--line-strong)")} nodeBorderRadius={16} ariaLabel="Overview of the flow" />}
          </ReactFlow>
          <div role="toolbar" aria-label="Canvas tools" className="absolute left-3 top-3 z-10 flex max-w-[calc(100%-1.5rem)] gap-0.5 overflow-x-auto rounded-xl border border-line-strong bg-card p-1 shadow-pop">
            {!wide && tool("Add a step", <Plus />, () => setDrawer("add"))}
            {tool("Undo (Ctrl+Z)", <Undo2 />, undo, !past.current.length)}{tool("Redo (Ctrl+Shift+Z)", <Redo2 />, redo, !future.current.length)}
            {tool("Copy (Ctrl+C)", <Copy />, actions.copy, !selected.length)}{tool("Paste (Ctrl+V)", <ClipboardPaste />, actions.paste)}{tool("Duplicate (Ctrl+D)", <CopyPlus />, actions.duplicate, !selected.length)}
            {tool("Delete (Del)", <Trash2 />, actions.remove, !anySelected)}{tool("Tidy up the layout", <LayoutTemplate />, actions.layout)}
            <span className="mx-1 my-1.5 w-px shrink-0 bg-line-strong" aria-hidden />
            {player.playing ? tool("Stop playing", <CircleStop />, endRun) : isGated(graph) ? <Menu trigger={<Button variant="ghost" size="iconSm" aria-label="Play the flow" disabled={!s.nodes.length}><Route /></Button>} header="Play it as someone who…" items={SCENARIOS.map((x) => ({ label: { new: "follows after being asked", follower: "already follows", never: "never follows", error: "cannot be checked" }[x.value], icon: <Play />, onSelect: () => playDraft(x.value) }))} /> : tool("Play the flow", <Route />, () => playDraft("follower"), !s.nodes.length)}
            {!wide && tool("Step, preview and problems", <PencilLine />, () => setDrawer("panel"))}
          </div>
          {player.playing && (
            <div role="status" className="absolute inset-x-3 bottom-3 z-10 mx-auto flex max-w-md items-center gap-3 rounded-xl border border-line-strong bg-card px-3.5 py-2.5 text-sm shadow-pop max-lg:bottom-28">
              <span className="min-w-0 flex-1"><span className="block truncate font-medium">{player.finished ? (runId ? `This conversation: ${real.data?.status ?? "finished"}` : "The path is complete") : spec(s.nodes.find((n) => n.id === player.node)?.data.kind ?? "")?.label}</span>
                <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-raised"><span className="block h-full rounded-full bg-gold transition-[width] duration-300" style={{ width: `${(100 * player.at) / player.total}%` }} /></span></span>
              <span className="text-xs tabular-nums text-muted">{player.at} / {player.total}</span><Button size="sm" variant="ghost" onClick={endRun}>Close</Button>
            </div>)}
          {!s.nodes.length && <p className="pointer-events-none absolute inset-0 grid place-items-center p-6 text-center text-muted">Add a trigger to begin, then connect it to an action.</p>}
        </div>
        {wide && <aside className="w-80 shrink-0 border-l border-line bg-sidebar xl:w-[22rem]">{side}</aside>}
      </div>
      <Drawer open={drawer === "add"} onOpenChange={(o) => setDrawer(o ? "add" : "")} title="Add a step" side="left">{palette}</Drawer>
      <Drawer open={drawer === "panel" && !wide} onOpenChange={(o) => setDrawer(o ? "panel" : "")} title={name}>{side}</Drawer>
      <Drawer open={drawer === "versions"} onOpenChange={(o) => setDrawer(o ? "versions" : "")} title="Version history">
        <Versions id={a.id} dirty={dirty} onRestore={(x) => {
          remember(); const next = toFlow(x.graph); setS(next); adopt({ ...x, has_unpublished_changes: true }); setIssues(x.issues ?? []); setSaved({ graph: JSON.stringify(toGraph(next)), logic: logicOf(x.graph), name }); setDrawer("");
        }} />
      </Drawer>
    </div></RunContext.Provider>
  );
}

function Palette({ catalog, onAdd }: { catalog: Catalog; onAdd: (kind: string) => void }) {
  return (
    <div className="space-y-5 p-3">{["Trigger", "Condition", "Action"].map((g) => (
      <section key={g}><h2 className="mb-1.5 px-2 text-sm font-semibold">{g}s</h2>
        <ul>{catalog.nodes.filter((n) => groupOf(n.type) === g).map((n) => {
          const Icon = iconOf(n.type);
          return <li key={n.type}><button type="button" draggable onDragStart={(e) => { e.dataTransfer.setData("application/victorflow", n.type); e.dataTransfer.effectAllowed = "copy"; }} onClick={() => onAdd(n.type)}
            className="flex w-full cursor-grab items-center gap-2.5 rounded-lg px-2 py-2 text-left text-sm text-muted transition-colors hover:bg-raised hover:text-text active:cursor-grabbing"><Icon className={cn("size-4 shrink-0", g === "Trigger" ? "text-copper-ink" : g === "Condition" ? "text-info" : "text-gold-ink")} aria-hidden />{n.label}</button></li>;
        })}</ul></section>))}</div>
  );
}

type Version = { id: string; number: number; note: string | null; created_at: string; live: boolean; nodes: number };
function Versions({ id, dirty, onRestore }: { id: string; dirty: boolean; onRestore: (a: Automation) => void }) {
  const { env } = useSession();
  const confirm = useConfirm();
  const q = useQuery({ queryKey: ["versions", env, id], queryFn: () => api<{ items: Version[] }>(`/automations/${id}/versions`), staleTime: 0 });
  const restore = useMutation({ mutationFn: (v: Version) => api<Automation>(`/automations/${id}/versions/${v.id}/restore`, { method: "POST" }), onSuccess: (x, v) => { toast.success(`Version ${v.number} is now your draft. Publish it to make it live.`); onRestore(x); }, onError: (e) => toast.error(e.message) });
  if (q.error) return <div className="p-4"><ErrorState error={q.error} retry={q.refetch} /></div>;
  if (!q.data) return <div className="p-4"><SkeletonRows rows={3} /></div>;
  if (!q.data.items.length) return <p className="p-4 text-sm text-muted">Every time you publish, a version is kept here.</p>;
  return (
    <ul className="divide-y divide-line">{q.data.items.map((v) => (
      <li key={v.id} className="flex items-center justify-between gap-3 p-4 text-sm">
        <div><p className="flex items-center gap-2 font-medium">Version {v.number}{v.live && <Badge tone="ok">Live</Badge>}</p><p className="text-muted">{when(v.created_at)}, {plural(v.nodes, "step")}</p>{v.note && <p className="text-faint">{v.note}</p>}</div>
        <Button size="sm" loading={restore.isPending && restore.variables?.id === v.id} onClick={async () => { if (!dirty || (await confirm({ title: `Load version ${v.number}?`, body: "Your unsaved changes will be replaced.", confirm: "Load version", danger: true }))) restore.mutate(v); }}>Restore</Button>
      </li>))}</ul>
  );
}
