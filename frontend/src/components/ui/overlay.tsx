import * as Alert from "@radix-ui/react-alert-dialog";
import * as D from "@radix-ui/react-dialog";
import * as M from "@radix-ui/react-dropdown-menu";
import * as T from "@radix-ui/react-tooltip";
import { X } from "lucide-react";
import { createContext, useCallback, useContext, useRef, useState, type ReactElement, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./button";

const veil = "fixed inset-0 z-50 bg-black/65 data-[state=open]:animate-in";

export function Dialog({ open, onOpenChange, title, description, children, wide }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: string; children: ReactNode; wide?: boolean }) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className={veil} />
        <D.Content {...(description ? {} : { "aria-describedby": undefined })} className={cn("fixed left-1/2 top-1/2 z-50 flex max-h-[90dvh] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-line bg-card shadow-2xl", wide ? "max-w-3xl" : "max-w-lg")}>
          <header className="flex items-start justify-between gap-4 border-b border-line p-5">
            <div>
              <D.Title className="font-display text-lg font-semibold">{title}</D.Title>
              {description && <D.Description className="mt-1 text-sm text-muted">{description}</D.Description>}
            </div>
            <D.Close asChild><Button variant="ghost" size="iconSm" aria-label="Close"><X /></Button></D.Close>
          </header>
          <div className="overflow-y-auto p-5">{children}</div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

export function Drawer({ open, onOpenChange, title, children, side = "right" }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; children: ReactNode; side?: "left" | "right" }) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className={veil} />
        <D.Content aria-describedby={undefined} className={cn("fixed inset-y-0 z-50 flex w-[min(26rem,92vw)] flex-col border-line bg-card shadow-2xl", side === "right" ? "right-0 border-l" : "left-0 border-r")}>
          <header className="flex items-center justify-between border-b border-line p-4">
            <D.Title className="font-display text-lg font-semibold">{title}</D.Title>
            <D.Close asChild><Button variant="ghost" size="iconSm" aria-label="Close"><X /></Button></D.Close>
          </header>
          <div className="flex-1 overflow-y-auto">{children}</div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

type Ask = { title: string; body: ReactNode; confirm: string; danger?: boolean };
const ConfirmContext = createContext<(a: Ask) => Promise<boolean>>(async () => false);
export const useConfirm = () => useContext(ConfirmContext);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [ask, setAsk] = useState<Ask | null>(null);
  const resolve = useRef<(v: boolean) => void>(() => {});
  const confirm = useCallback((a: Ask) => new Promise<boolean>((r) => { resolve.current = r; setAsk(a); }), []);
  const close = (v: boolean) => { resolve.current(v); setAsk(null); };
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Alert.Root open={!!ask} onOpenChange={(o) => !o && close(false)}>
        <Alert.Portal>
          <Alert.Overlay className={veil} />
          <Alert.Content className="fixed left-1/2 top-1/2 z-[60] w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-line bg-card p-6 shadow-2xl">
            <Alert.Title className="font-display text-lg font-semibold">{ask?.title}</Alert.Title>
            <Alert.Description asChild><div className="mt-2 text-sm text-muted">{ask?.body}</div></Alert.Description>
            <div className="mt-6 flex flex-wrap justify-end gap-2">
              <Alert.Cancel asChild><Button>Cancel</Button></Alert.Cancel>
              <Button variant={ask?.danger ? "solidDanger" : "primary"} onClick={() => close(true)}>{ask?.confirm}</Button>
            </div>
          </Alert.Content>
        </Alert.Portal>
      </Alert.Root>
    </ConfirmContext.Provider>
  );
}

export type MenuItem = { label: string; icon?: ReactNode; onSelect: () => void; danger?: boolean; disabled?: boolean };
export function Menu({ trigger, items, header }: { trigger: ReactElement; items: MenuItem[]; header?: ReactNode }) {
  return (
    <M.Root>
      <M.Trigger asChild>{trigger}</M.Trigger>
      <M.Portal>
        <M.Content align="end" sideOffset={6} className="z-50 min-w-48 rounded-xl border border-line-strong bg-raised p-1 shadow-xl">
          {header && <div className="border-b border-line px-3 py-2 text-sm">{header}</div>}
          {items.map((i) => (
            <M.Item key={i.label} disabled={i.disabled} onSelect={i.onSelect} className={cn("flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-sm outline-none data-[disabled]:cursor-not-allowed data-[highlighted]:bg-line data-[disabled]:opacity-45 [&_svg]:size-4", i.danger && "text-bad-ink")}>
              {i.icon}{i.label}
            </M.Item>
          ))}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}

export function Tip({ text, children, side }: { text: string; children: ReactElement; side?: "right" }) {
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal><T.Content side={side} sideOffset={6} className="z-[80] max-w-64 rounded-lg border border-line-strong bg-raised px-2.5 py-1.5 text-xs shadow-lg">{text}</T.Content></T.Portal>
    </T.Root>
  );
}
export const TipProvider = T.Provider;
