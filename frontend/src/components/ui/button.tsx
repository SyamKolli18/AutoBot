import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { LoaderCircle } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const styles = cva("inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg font-medium transition-colors disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0", {
  variants: {
    variant: {
      primary: "bg-gold text-on-gold hover:bg-[color-mix(in_srgb,var(--gold)_88%,white)]",
      secondary: "border border-line-strong bg-card text-text hover:bg-raised",
      ghost: "text-muted hover:bg-raised hover:text-text",
      danger: "border border-bad/50 text-bad-ink hover:bg-bad/10",
      solidDanger: "bg-[#c92a2a] text-white hover:bg-[#b02525]",
    },
    size: { md: "h-10 px-4 text-sm", sm: "h-9 px-3 text-sm", icon: "size-10", iconSm: "size-9" },
  },
  defaultVariants: { variant: "secondary", size: "md" },
});

export type ButtonProps = ComponentProps<"button"> & VariantProps<typeof styles> & { asChild?: boolean; loading?: boolean };

export function Button({ className, variant, size, asChild, loading, children, disabled, type = "button", ...props }: ButtonProps) {
  if (asChild) return <Slot className={cn(styles({ variant, size }), className)} {...props}>{children}</Slot>;
  return (
    <button type={type} className={cn(styles({ variant, size }), className)} disabled={disabled || loading} aria-busy={loading || undefined} {...props}>
      {loading && <LoaderCircle className="animate-spin" aria-hidden />}
      {children}
    </button>
  );
}
