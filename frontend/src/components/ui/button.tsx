import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { LoaderCircle } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const styles = cva("inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[10px] font-medium transition-[background-color,border-color,color,transform,box-shadow] active:scale-[0.97] disabled:opacity-45 disabled:active:scale-100 [&_svg]:size-4 [&_svg]:shrink-0", {
  variants: {
    variant: {
      primary: "bg-gold text-on-gold shadow-[inset_0_1px_0_rgb(255_255_255/0.35)] hover:bg-champagne",
      secondary: "border border-line-strong bg-raised/60 text-text shadow-card hover:bg-hover",
      ghost: "text-muted hover:bg-raised hover:text-text",
      danger: "border border-bad/45 text-bad-ink hover:bg-bad/10",
      solidDanger: "bg-[#c92a2a] text-white hover:bg-[#b02525]",
    },
    size: { lg: "h-12 px-6 text-base", md: "h-10 px-4 text-sm", sm: "h-9 px-3 text-sm", icon: "size-10", iconSm: "size-9" },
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
