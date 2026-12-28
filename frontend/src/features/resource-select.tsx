import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/form";
import { ResourceDialog } from "@/features/resource-dialog";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { Resource } from "@/lib/types";

export function ResourceSelect({ value, onChange, error }: { value: string; onChange: (id: string) => void; error?: string }) {
  const { env } = useSession();
  const [open, setOpen] = useState(false);
  const list = useQuery({ queryKey: ["resources", env, "", ""], queryFn: () => api<{ items: Resource[] }>("/resources") });
  return (
    <div className="flex items-end gap-2">
      <Field label="Resource" error={error} className="min-w-0 flex-1"><Select value={value} onChange={onChange} placeholder={list.data?.items.length ? "Choose a resource" : "No resources yet"} options={(list.data?.items ?? []).map((r) => ({ value: r.id, label: `${r.name}${r.enabled ? "" : " (off)"}` }))} /></Field>
      <Button onClick={() => setOpen(true)}><Plus />New</Button>
      <ResourceDialog open={open} onOpenChange={setOpen} onSaved={(r) => onChange(r.id)} />
    </div>
  );
}
