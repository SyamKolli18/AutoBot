import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { useConfirm } from "@/components/ui/overlay";
import { api, ApiError } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { Automation } from "@/lib/types";

/** Publish, including the one-time acknowledgement for follow-to-unlock flows. */
export function usePublish(onDone?: (a: Automation) => void) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  return useMutation({
    mutationFn: async (id: string) => {
      try {
        return await api<Automation>(`/automations/${id}/publish`, { body: {} });
      } catch (e) {
        if (e instanceof ApiError && e.code === "follow_gate_acknowledgement" && (await confirm({ title: "Check Meta's rules first", body: e.message, confirm: "I understand, publish" })))
          return api<Automation>(`/automations/${id}/publish`, { body: { acknowledge_follow_gate: true } });
        throw e;
      }
    },
    onSuccess: (a) => { void qc.invalidateQueries(); toast.success(`“${a.name}” is live.`); onDone?.(a); },
    onError: (e) => { if (!(e instanceof ApiError && e.code === "follow_gate_acknowledgement")) toast.error(e.message); },
  });
}

/** Copies the draft into the simulation workspace and opens the simulator there. */
export function useTest() {
  const { switchEnv } = useSession();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: (id: string) => api<{ automation_id: string; media_id: string | null }>(`/automations/${id}/simulate`, { method: "POST" }),
    onSuccess: (r) => { switchEnv("sim"); navigate(`/simulator${r.media_id ? `?media=${r.media_id}` : ""}`); toast.success("The draft was copied to the simulator."); },
    onError: (e) => toast.error(e.message),
  });
}
