import { motion, useMotionValue, useSpring, useTransform } from "framer-motion";
import type { PointerEvent, ReactNode } from "react";
import { useCalm } from "@/lib/prefs";
import { cn } from "@/lib/utils";

/** A phone with a real body: back, rims and glass stacked in 3D space. It turns a little with the pointer and lies flat while someone types in it, or already when hovered if `steady`. */
export function Phone({ children, className, label, turn = -7, steady }: { children: ReactNode; className?: string; label: string; turn?: number; steady?: boolean }) {
  const calm = useCalm();
  const x = useMotionValue(0), y = useMotionValue(0), flat = useMotionValue(1);
  const spring = { stiffness: 120, damping: 18 };
  const rotateY = useSpring(useTransform(() => (turn + x.get() * 5) * flat.get()), spring), rotateX = useSpring(useTransform(() => (3 - y.get() * 4) * flat.get()), spring);
  const move = (e: PointerEvent<HTMLElement>) => { if (e.pointerType !== "mouse") return; if (steady) return flat.set(0); const b = e.currentTarget.getBoundingClientRect(); x.set((e.clientX - b.left) / b.width * 2 - 1); y.set((e.clientY - b.top) / b.height * 2 - 1); };
  const rest = () => { x.set(0); y.set(0); flat.set(1); };
  return (
    <section aria-label={label} className={cn("phone-stage", className)} onPointerMove={move} onPointerLeave={rest} onFocusCapture={() => flat.set(0)} onBlurCapture={() => flat.set(1)}>
      <motion.div className="phone h-full" style={calm ? undefined : { rotateX, rotateY }}>
        <div className="phone-back" style={{ transform: "translateZ(calc(var(--d) * -1))", boxShadow: "0 40px 60px -20px rgb(0 0 0 / 0.5)" }} />
        {[-0.75, -0.45, -0.15, 0.15, 0.45, 0.75].map((z) => <div key={z} className="phone-rim" style={{ transform: `translateZ(calc(var(--d) * ${z}))` }} />)}
        <div className="phone-face h-full">
          <div className="relative flex h-full flex-col overflow-hidden rounded-[26px] bg-card">
            <div aria-hidden className="relative z-10 flex h-8 shrink-0 items-center justify-center"><span className="h-[5px] w-14 rounded-full bg-line-strong" /></div>
            {children}
          </div>
        </div>
      </motion.div>
    </section>
  );
}
