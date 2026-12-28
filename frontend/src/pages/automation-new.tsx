import { useQuery } from "@tanstack/react-query";
import { Check, Workflow } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, Empty, ErrorState, PageHeader, SkeletonRows } from "@/components/ui/display";
import { Field, Input, Select } from "@/components/ui/form";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { AccountsResponse, Automation, Catalog } from "@/lib/types";
import { cn } from "@/lib/utils";

export function NewAutomation() {
  const { env, switchEnv } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const media = params.get("media");
  const catalog = useQuery({ queryKey: ["catalog"], queryFn: () => api<Catalog>("/automation-catalog"), staleTime: Infinity });
  const accounts = useQuery({ queryKey: ["accounts", env], queryFn: () => api<AccountsResponse>("/accounts") });
  const usable = accounts.data?.items.filter((a) => a.status === "connected") ?? [];
  const [account, setAccount] = useState("");
  const [template, setTemplate] = useState(params.get("blank") ? "blank" : "comment_follow_link");
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const wantedAccount = params.get("account");
  useEffect(() => { if (!account && usable.length) setAccount(usable.find((a) => a.id === wantedAccount)?.id ?? usable[0].id); }, [account, usable, wantedAccount]);
  const chosen = catalog.data?.templates.find((t) => t.id === template);
  const title = name ?? chosen?.name ?? "Untitled flow";

  const create = async () => {
    setBusy(true);
    try {
      const wizard = chosen && { ...chosen.wizard, ...(media && chosen.wizard.trigger === "comment" ? { media_ids: [media] } : {}) };
      const a = await api<Automation>("/automations", { body: { account_id: account, name: title, template, wizard } });
      navigate(wizard ? `/automations/${a.id}` : `/automations/${a.id}/flow`, { replace: true });
    } catch (e) { toast.error((e as Error).message); setBusy(false); }
  };

  if (catalog.error || accounts.error) return <ErrorState error={catalog.error ?? accounts.error} retry={() => { void catalog.refetch(); void accounts.refetch(); }} />;
  if (!catalog.data || !accounts.data) return <SkeletonRows />;
  if (!usable.length) return <Empty title="Connect an account first" body="An automation belongs to one Instagram account. You can also try everything in simulation."><Button asChild variant="primary"><Link to="/accounts">Connect Instagram</Link></Button><Button onClick={() => switchEnv("sim")}>Switch to simulation</Button></Empty>;
  const options = [...catalog.data.templates, { id: "blank", name: "Blank flow", description: "Start with an empty canvas in the flow builder." }];
  return (
    <>
      <PageHeader title="New automation" description="Pick a starting point. Every message can be changed in the next step." />
      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div role="radiogroup" aria-label="Template" className="grid content-start gap-3 sm:grid-cols-2">
          {options.map((t) => (
            <button key={t.id} type="button" role="radio" aria-checked={template === t.id} onClick={() => setTemplate(t.id)} className={cn("flex items-start gap-3 rounded-xl border bg-card p-4 text-left transition-colors", template === t.id ? "border-gold" : "border-line hover:border-line-strong")}>
              <span className={cn("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border", template === t.id ? "border-gold bg-gold text-on-gold" : "border-line-strong text-faint")}>{template === t.id ? <Check className="size-3.5" /> : t.id === "blank" && <Workflow className="size-3" />}</span>
              <span><span className="block font-medium">{t.name}</span><span className="mt-0.5 block text-sm text-muted">{t.description}</span></span>
            </button>
          ))}
        </div>
        <Card className="h-fit space-y-4 p-5 lg:sticky lg:top-0">
          <Field label="Name" hint="Only you see this."><Input value={title} maxLength={160} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Instagram account"><Select value={account} onChange={setAccount} options={usable.map((a) => ({ value: a.id, label: `@${a.username}` }))} /></Field>
          <Button variant="primary" className="w-full" loading={busy} disabled={!title.trim() || !account} onClick={create}>Continue</Button>
        </Card>
      </div>
    </>
  );
}
