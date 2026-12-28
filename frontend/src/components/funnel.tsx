import { motion } from "framer-motion";
import { num } from "@/lib/utils";

/** Steps of a journey. The bar is the count, the small number is the share of the step before. */
export function Funnel({ steps }: { steps: [string, number][] }) {
  const max = Math.max(1, ...steps.map((s) => s[1]));
  return (
    <ol className="space-y-2.5">{steps.map(([label, n], i) => {
      const before = i ? steps[i - 1][1] : 0;
      return (
        <li key={label} className="text-sm">
          <div className="mb-1 flex items-baseline justify-between gap-3"><span className="text-muted">{label}</span><span className="tabular-nums">{i > 0 && before > 0 && <span className="mr-3 text-xs text-faint">{Math.round((100 * n) / before)}%</span>}<span className="font-medium">{num(n)}</span></span></div>
          <div className="h-2.5 overflow-hidden rounded-[4px] bg-raised"><motion.div className="h-full origin-left rounded-[4px] bg-[var(--chart-1)]" style={{ width: `${(100 * n) / max}%` }} initial={{ scaleX: 0 }} whileInView={{ scaleX: 1 }} viewport={{ once: true }} transition={{ duration: 0.7, delay: i * 0.07, ease: [0.2, 0.8, 0.2, 1] }} /></div>
        </li>);
    })}</ol>
  );
}
