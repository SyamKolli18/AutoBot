import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { FileUp } from "lucide-react";
import { useEffect, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { ErrorState, Segmented } from "@/components/ui/display";
import { Field, Input, Select, Switch, Textarea } from "@/components/ui/form";
import { Dialog } from "@/components/ui/overlay";
import { api } from "@/lib/api";
import type { Resource } from "@/lib/types";

export const CATEGORIES = [["google_drive", "Google Drive"], ["google_docs", "Google Docs"], ["pdf", "PDF"], ["zip", "ZIP"], ["website", "Website"], ["notion", "Notion"], ["github", "GitHub"], ["video", "Video"], ["link", "Other link"]].map(([value, label]) => ({ value, label }));
const schema = z.object({
  name: z.string().trim().min(1, "Enter a name").max(160), description: z.string().max(1000), category: z.string(), url: z.string().trim().refine((v) => !v || /^https:\/\/[^\s]+\.[^\s]+/.test(v), "Enter a link that starts with https://"),
  button_label: z.string().trim().min(1, "Enter a label").max(20, "Up to 20 characters"), enabled: z.boolean(), expires_at: z.string(), track_clicks: z.boolean(), link_ttl_hours: z.string().refine((v) => !v || (/^\d+$/.test(v) && +v >= 1 && +v <= 8760), "Between 1 and 8760 hours"),
});
type Values = z.infer<typeof schema>;
const blank: Values = { name: "", description: "", category: "google_drive", url: "", button_label: "DOWNLOAD NOW", enabled: true, expires_at: "", track_clicks: true, link_ttl_hours: "" };
const local = (iso: string) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };

export function ResourceDialog({ open, onOpenChange, resource, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; resource?: Resource | null; onSaved?: (r: Resource) => void }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<"link" | "file">("link");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const f = useForm<Values>({ resolver: zodResolver(schema), defaultValues: blank });
  const e = f.formState.errors;
  const isFile = resource ? resource.kind === "file" : mode === "file";
  useEffect(() => {
    if (!open) return;
    setError(null); setFile(null); setMode("link");
    f.reset(resource ? { ...blank, name: resource.name, description: resource.description ?? "", category: resource.category, button_label: resource.button_label, enabled: resource.enabled, expires_at: resource.expires_at ? local(resource.expires_at) : "", track_clicks: resource.track_clicks, link_ttl_hours: resource.link_ttl_hours ? String(resource.link_ttl_hours) : "" } : blank);
    if (resource?.kind === "link") void api<{ url: string }>(`/resources/${resource.id}/url`).then((r) => f.setValue("url", r.url)).catch(setError);
  }, [open, resource, f]);

  const save = f.handleSubmit(async (v) => {
    setError(null);
    if (!resource && !isFile && !v.url) return f.setError("url", { message: "Enter a link" });
    if (!resource && isFile && !file) return setError(new Error("Choose a file first."));
    try {
      let saved: Resource;
      if (!resource && isFile) {
        const form = new FormData();
        form.set("file", file!); form.set("name", v.name); form.set("button_label", v.button_label);
        saved = await api<Resource>("/resources/files", { form });
      } else {
        const body = { ...v, url: isFile ? null : v.url || null, description: v.description || null, expires_at: v.expires_at ? new Date(v.expires_at).toISOString() : null, link_ttl_hours: v.link_ttl_hours ? Number(v.link_ttl_hours) : null };
        saved = await api<Resource>(resource ? `/resources/${resource.id}` : "/resources", { method: resource ? "PUT" : "POST", body });
      }
      await qc.invalidateQueries({ queryKey: ["resources"] });
      toast.success(resource ? "Resource saved." : "Resource added.");
      onSaved?.(saved); onOpenChange(false);
    } catch (x) { setError(x as Error); }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={resource ? "Edit resource" : "New resource"} description="The link is stored encrypted and only sent after your conditions are met.">
      {/* This form can sit inside the wizard's form, so the event must not bubble through the React tree. */}
      <form noValidate onSubmit={(ev) => { ev.preventDefault(); ev.stopPropagation(); void save(); }} className="space-y-4">
        {error && <ErrorState error={error} />}
        {!resource && <Segmented label="Resource type" value={mode} onChange={setMode} options={[{ value: "link", label: "Link" }, { value: "file", label: "Upload a file" }]} />}
        <Field label="Name" error={e.name?.message}><Input {...f.register("name")} /></Field>
        {isFile ? !resource && (
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-dashed border-line-strong p-6 text-center text-sm hover:border-gold/60 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-gold">
            <FileUp className="size-6 text-copper-ink" /><span className="font-medium">{file ? file.name : "Choose a PDF, ZIP, PNG or JPG"}</span><span className="text-muted">Up to 20 MB. Stored encrypted in your database.</span>
            <input type="file" accept=".pdf,.zip,.png,.jpg,.jpeg" className="sr-only" onChange={(ev) => { const x = ev.target.files?.[0] ?? null; setFile(x); if (x && !f.getValues("name")) f.setValue("name", x.name.replace(/\.[^.]+$/, "")); }} />
          </label>
        ) : <Field label="Link" error={e.url?.message} hint="Anyone who receives an ordinary Google Drive link can forward it."><Input type="url" inputMode="url" placeholder="https://drive.google.com/…" {...f.register("url")} /></Field>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Button label" error={e.button_label?.message}><Input maxLength={20} {...f.register("button_label")} /></Field>
          {!(isFile && !resource) && <Controller name="category" control={f.control} render={({ field }) => <Field label="Category"><Select value={field.value} onChange={field.onChange} options={CATEGORIES} /></Field>} />}
        </div>
        {!(isFile && !resource) && <>
          <Field label="Description"><Textarea className="min-h-16" {...f.register("description")} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Stop sending after" hint="Optional" error={e.expires_at?.message}><Input type="datetime-local" {...f.register("expires_at")} /></Field>
            <Field label="Each link works for (hours)" hint="Optional" error={e.link_ttl_hours?.message}><Input inputMode="numeric" {...f.register("link_ttl_hours")} /></Field>
          </div>
          <Controller name="track_clicks" control={f.control} render={({ field }) => <Switch checked={field.value} onChange={field.onChange} disabled={isFile} label="Track clicks" hint="Sends a private VictorFlow link that redirects to yours. Needs a public address in live mode." />} />
          <Controller name="enabled" control={f.control} render={({ field }) => <Switch checked={field.value} onChange={field.onChange} label="Available" hint="Turn off to stop sending it everywhere." />} />
        </>}
        <div className="flex justify-end gap-2 pt-2"><Button onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" variant="primary" loading={f.formState.isSubmitting}>{resource ? "Save changes" : "Add resource"}</Button></div>
      </form>
    </Dialog>
  );
}
