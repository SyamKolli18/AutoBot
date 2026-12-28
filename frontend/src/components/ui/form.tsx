import * as SelectPrimitive from "@radix-ui/react-select";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { Check, ChevronDown, X } from "lucide-react";
import { cloneElement, isValidElement, useId, useState, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const box = "w-full rounded-[10px] border border-line-strong bg-bg px-3 text-sm text-text transition-[border-color,box-shadow] hover:border-faint focus-visible:border-gold focus-visible:outline-2 aria-invalid:border-bad";

export const Input = ({ className, ...p }: ComponentProps<"input">) => <input className={cn(box, "h-10", className)} {...p} />;
export const Textarea = ({ className, ...p }: ComponentProps<"textarea">) => <textarea className={cn(box, "min-h-24 py-2.5 leading-relaxed", className)} {...p} />;

/** Label, control, hint and error, connected for screen readers. */
export function Field({ label, hint, error, children, className, count }: { label: string; hint?: ReactNode; error?: string; children: ReactElement<any>; className?: string; count?: [number, number] }) {
  const id = useId();
  const described = [hint && `${id}-h`, error && `${id}-e`].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cn("space-y-1.5", className)}>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium">{label}</label>
        {count && <span className={cn("text-xs tabular-nums", count[0] > count[1] ? "font-medium text-bad-ink" : "text-faint")}>{count[0]} / {count[1]}</span>}
      </div>
      {isValidElement(children) && cloneElement(children as ReactElement<Record<string, unknown>>, { id, "aria-describedby": described, "aria-invalid": error ? true : undefined })}
      {error && <p id={`${id}-e`} className="text-sm text-bad-ink">{error}</p>}
      {hint && <p id={`${id}-h`} className="text-sm text-muted">{hint}</p>}
    </div>
  );
}

export type Option = { value: string; label: string };
const EMPTY = "__none";
export function Select({ value, onChange, options, placeholder, className, id, ...aria }: { value: string; onChange: (v: string) => void; options: Option[]; placeholder?: string; className?: string; id?: string; "aria-label"?: string; "aria-describedby"?: string; "aria-invalid"?: boolean }) {
  return (
    <SelectPrimitive.Root value={value === "" ? (options.some((o) => o.value === "") ? EMPTY : "") : value} onValueChange={(v) => onChange(v === EMPTY ? "" : v)}>
      <SelectPrimitive.Trigger id={id} {...aria} className={cn(box, "flex h-10 items-center justify-between gap-2 text-left data-[placeholder]:text-faint [&>span:first-child]:truncate", className)}>
        <SelectPrimitive.Value placeholder={placeholder} />
        <ChevronDown className="size-4 shrink-0 text-faint" aria-hidden />
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content position="popper" sideOffset={4} className="popover z-[70] max-h-72 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-xl border border-line-strong bg-raised shadow-pop">
          <SelectPrimitive.Viewport className="p-1">
            {options.map((o) => (
              <SelectPrimitive.Item key={o.value} value={o.value || EMPTY} className="relative flex cursor-pointer items-center rounded-md py-2 pl-8 pr-3 text-sm outline-none data-[highlighted]:bg-hover">
                <SelectPrimitive.ItemIndicator className="absolute left-2"><Check className="size-4 text-gold-ink" /></SelectPrimitive.ItemIndicator>
                <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

export function Switch({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <label htmlFor={id} className="text-sm font-medium">{label}</label>
        {hint && <p id={`${id}-h`} className="text-sm text-muted">{hint}</p>}
      </div>
      <SwitchPrimitive.Root id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} aria-describedby={hint ? `${id}-h` : undefined}
        className="relative mt-0.5 h-6 w-11 shrink-0 rounded-full border border-line-strong bg-raised transition-colors data-[state=checked]:border-gold data-[state=checked]:bg-gold disabled:opacity-50">
        <SwitchPrimitive.Thumb className="block size-4 translate-x-1 rounded-full bg-muted transition-transform duration-200 data-[state=checked]:translate-x-[1.35rem] data-[state=checked]:bg-on-gold" />
      </SwitchPrimitive.Root>
    </div>
  );
}

/** Keywords as removable chips. Enter, comma or leaving the field adds the text. */
export function Chips({ value, onChange, placeholder, id, max = 100, ...aria }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string; id?: string; max?: number; "aria-describedby"?: string; "aria-invalid"?: boolean }) {
  const [text, setText] = useState("");
  const add = (raw: string) => {
    const next = raw.split(",").map((s) => s.trim()).filter(Boolean);
    if (next.length) onChange([...new Set([...value, ...next])].slice(0, max));
    setText("");
  };
  return (
    <div className={cn(box, "flex min-h-10 flex-wrap items-center gap-1.5 py-1.5", aria["aria-invalid"] && "border-bad")}>
      {value.map((k) => (
        <span key={k} className="inline-flex items-center gap-1 rounded-md bg-raised py-0.5 pl-2 pr-1 text-sm">
          {k}
          <button type="button" aria-label={`Remove ${k}`} className="grid size-5 place-items-center rounded text-faint hover:text-text" onClick={() => onChange(value.filter((x) => x !== k))}><X className="size-3.5" /></button>
        </span>
      ))}
      <input id={id} {...aria} value={text} placeholder={value.length ? "" : placeholder} className="h-7 min-w-24 flex-1 bg-transparent outline-none"
        onChange={(e) => (e.target.value.includes(",") ? add(e.target.value) : setText(e.target.value))} onBlur={() => add(text)}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); add(text); }
          else if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1));
        }} />
    </div>
  );
}
