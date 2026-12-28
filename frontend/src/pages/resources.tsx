import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CopyPlus, Ellipsis, FileDown, FolderDown, Link2, PencilLine, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Empty, ErrorState, PageHeader, SkeletonRows } from "@/components/ui/display";
import { Input, Select } from "@/components/ui/form";
import { Menu, useConfirm } from "@/components/ui/overlay";
import { CATEGORIES, ResourceDialog } from "@/features/resource-dialog";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { Resource } from "@/lib/types";
import { bytes, num, plural, when } from "@/lib/utils";

export function Resources() {
  const { env } = useSession();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [edit, setEdit] = useState<Resource | null | undefined>();
  const list = useQuery({ queryKey: ["resources", env, q, category], queryFn: () => api<{ items: Resource[] }>(`/resources?q=${encodeURIComponent(q)}&category=${category}`), placeholderData: (p) => p });
  const act = useMutation({
    mutationFn: ({ r, action }: { r: Resource; action: "duplicate" | "delete" }) => api(`/resources/${r.id}${action === "duplicate" ? "/duplicate" : ""}`, { method: action === "duplicate" ? "POST" : "DELETE" }),
    onSuccess: (_, v) => { void qc.invalidateQueries({ queryKey: ["resources"] }); toast.success(v.action === "delete" ? "Resource deleted." : "Resource duplicated."); }, onError: (e) => toast.error(e.message),
  });
  return (
    <>
      <PageHeader title="Resources" description="Links and files your automations hand out."><Button variant="primary" onClick={() => setEdit(null)}><Plus />New resource</Button></PageHeader>
      <div className="mb-4 flex flex-wrap gap-2"><Input type="search" aria-label="Search resources" placeholder="Search by name" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" /><Select aria-label="Category" value={category} onChange={setCategory} options={[{ value: "", label: "All categories" }, ...CATEGORIES]} className="w-44" /></div>
      {list.error ? <ErrorState error={list.error} retry={list.refetch} /> : !list.data ? <SkeletonRows className="h-20" /> : !list.data.items.length ? (
        q || category ? <Empty title="No resource matches" body="Try another name or category." /> : <Empty icon={<FolderDown />} title="No resources yet" body="Add a Google Drive link, a website, or upload a PDF or ZIP. Automations send it once your conditions are met."><Button variant="primary" onClick={() => setEdit(null)}><Plus />New resource</Button></Empty>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card">{list.data.items.map((r) => {
          const expired = r.expires_at && new Date(r.expires_at) < new Date();
          return (
            <li key={r.id} className="flex flex-wrap items-center gap-x-5 gap-y-2 p-4 sm:px-5">
              {r.kind === "file" ? <FileDown className="size-5 text-copper-ink" aria-hidden /> : <Link2 className="size-5 text-copper-ink" aria-hidden />}
              <div className="min-w-0 flex-1 basis-56"><p className="flex flex-wrap items-center gap-2 font-medium"><button type="button" className="truncate hover:underline" onClick={() => setEdit(r)}>{r.name}</button>{!r.enabled && <Badge tone="warn">Off</Badge>}{expired && <Badge tone="bad">Expired</Badge>}</p>
                <p className="truncate text-sm text-muted">{CATEGORIES.find((c) => c.value === r.category)?.label}, {r.file ? `${r.file.name}, ${bytes(r.file.size)}` : r.url_host}</p></div>
              <div className="text-sm text-muted sm:w-48"><p><span className="font-medium tabular-nums text-text">{num(r.deliveries)}</span> sent{r.track_clicks && <>, <span className="font-medium tabular-nums text-text">{num(r.clicks)}</span> clicks</>}</p><p>{r.automations.length ? `Used in ${plural(r.automations.length, "automation")}` : `Added ${when(r.created_at)}`}</p></div>
              <Menu trigger={<Button variant="ghost" size="iconSm" aria-label={`More actions for ${r.name}`}><Ellipsis /></Button>} items={[
                { label: "Edit", icon: <PencilLine />, onSelect: () => setEdit(r) }, { label: "Duplicate", icon: <CopyPlus />, onSelect: () => act.mutate({ r, action: "duplicate" }) },
                { label: "Delete", icon: <Trash2 />, danger: true, onSelect: async () => { if (await confirm({ title: `Delete “${r.name}”?`, body: "Links people already received stop working if they are tracked.", confirm: "Delete resource", danger: true })) act.mutate({ r, action: "delete" }); } }]} />
            </li>);
        })}</ul>)}
      <ResourceDialog open={edit !== undefined} onOpenChange={(o) => !o && setEdit(undefined)} resource={edit} />
    </>
  );
}
