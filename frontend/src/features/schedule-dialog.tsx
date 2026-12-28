import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Dialog } from "@/components/ui/overlay";
import { api } from "@/lib/api";
import type { Automation } from "@/lib/types";
import { getZone, localInput } from "@/lib/utils";

export function ScheduleDialog({ automation: a, onClose }: { automation: Automation; onClose: () => void }) {
  const qc = useQueryClient();
  const [start, setStart] = useState(localInput(a.starts_at));
  const [end, setEnd] = useState(localInput(a.ends_at));
  const save = useMutation({
    mutationFn: (v: { starts_at: string | null; ends_at: string | null }) => api(`/automations/${a.id}/schedule`, { method: "PUT", body: v }),
    onSuccess: (_, v) => { void qc.invalidateQueries({ queryKey: ["automations"] }); toast.success(v.starts_at || v.ends_at ? "Schedule saved." : "Schedule removed."); onClose(); },
  });
  const wrong = start && end && end <= start ? "The end must be after the start." : save.error?.message;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Schedule" description={`When “${a.name}” may start new conversations. Open conversations can always finish.`}>
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); if (!(start && end && end <= start)) save.mutate({ starts_at: start || null, ends_at: end || null }); }}>
        <Field label="Start" hint="Leave empty to start as soon as it is published."><Input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label="End" hint={`Leave empty to keep it running. Times are in ${getZone()}.`} error={wrong}><Input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
        <div className="flex flex-wrap justify-end gap-2">
          {(a.starts_at || a.ends_at) && <Button type="button" onClick={() => save.mutate({ starts_at: null, ends_at: null })}>Remove schedule</Button>}
          <Button type="submit" variant="primary" disabled={save.isPending}>Save schedule</Button>
        </div>
      </form>
    </Dialog>
  );
}
