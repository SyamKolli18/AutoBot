import { motion } from "framer-motion";
import { useState, type ReactNode } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useCalm } from "@/lib/prefs";
import { day, num } from "@/lib/utils";
import { Card } from "./ui/display";
import { Button } from "./ui/button";

export type Series = { key: string; label: string; color: string };
type Row = Record<string, any>;

const axis = { tick: { fill: "var(--muted)", fontSize: 12 }, tickLine: false, axisLine: false } as const;

function Hover({ active, payload, label, series, format }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl border border-line-strong bg-raised px-3 py-2 text-sm shadow-pop">
      <p className="mb-1 font-medium">{format(label)}</p>
      {series.map((s: Series) => (
        <p key={s.key} className="flex items-center gap-2 text-muted"><span className="h-0.5 w-3 rounded" style={{ background: s.color }} />{s.label}<span className="ml-auto pl-4 font-medium tabular-nums text-text">{num(payload[0].payload[s.key])}</span></p>
      ))}
    </div>
  );
}

/** Chart card with a legend, hover values and a table view of the same numbers. */
export function ChartCard({ title, note, rows, series, x = "date", kind = "line", height = 260, formatX = day, action }: {
  title: string; note?: string; rows: Row[]; series: Series[]; x?: string; kind?: "line" | "bar" | "area"; height?: number; formatX?: (v: string) => string; action?: ReactNode;
}) {
  const [table, setTable] = useState(false);
  const draw = { isAnimationActive: !useCalm(), animationDuration: 650, animationEasing: "ease-out" as const };
  const empty = rows.every((r) => series.every((s) => !r[s.key]));
  const common = { data: rows, margin: { top: 8, right: 12, bottom: 0, left: -12 } };
  const shared = [
    <CartesianGrid key="g" vertical={false} stroke="var(--line)" />, <XAxis key="x" dataKey={x} tickFormatter={formatX} minTickGap={28} {...axis} />, <YAxis key="y" allowDecimals={false} width={48} {...axis} />,
    <Tooltip key="t" isAnimationActive={false} content={<Hover series={series} format={formatX} />} cursor={kind === "bar" ? { fill: "var(--raised)" } : { stroke: "var(--line-strong)" }} />,
  ];
  return (
    <Card role="group" aria-label={title} className="flex min-w-0 flex-col p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="font-semibold">{title}</h2>{note && <p className="text-sm text-muted">{note}</p>}</div>
        <div className="flex gap-2">{action}<Button size="sm" variant="ghost" onClick={() => setTable(!table)}>{table ? "Show chart" : "Show table"}</Button></div>
      </div>
      {series.length > 1 && !table && <ul className="mb-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">{series.map((s) => <li key={s.key} className="flex items-center gap-2"><span className="h-0.5 w-4 rounded" style={{ background: s.color }} />{s.label}</li>)}</ul>}
      {table ? (
        <div className="max-h-72 overflow-auto"><table className="w-full text-sm"><thead className="sticky top-0 bg-card text-left text-muted"><tr><th className="py-2 pr-4 font-medium">Date</th>{series.map((s) => <th key={s.key} className="py-2 pr-4 text-right font-medium">{s.label}</th>)}</tr></thead>
          <tbody>{rows.map((r) => <tr key={r[x]} className="border-t border-line"><td className="py-2 pr-4">{formatX(r[x])}</td>{series.map((s) => <td key={s.key} className="py-2 pr-4 text-right tabular-nums">{num(r[s.key])}</td>)}</tr>)}</tbody></table></div>
      ) : (
        <div className="relative" style={{ height }} role="img" aria-label={`${title}. Use “Show table” for the numbers.`}>
          <ResponsiveContainer width="100%" height="100%">
            {kind === "bar" ? <BarChart {...common} barGap={2}>{shared}{series.map((s) => <Bar key={s.key} dataKey={s.key} fill={s.color} radius={[4, 4, 0, 0]} maxBarSize={28} {...draw} />)}</BarChart>
              : kind === "area" ? <AreaChart {...common}>{shared}{series.map((s) => <Area key={s.key} dataKey={s.key} stroke={s.color} strokeWidth={2} fill={s.color} fillOpacity={0.12} {...draw} activeDot={{ r: 5 }} />)}</AreaChart>
                : <LineChart {...common}>{shared}{series.map((s) => <Line key={s.key} dataKey={s.key} stroke={s.color} strokeWidth={2} dot={rows.length < 3 ? { r: 4 } : false} activeDot={{ r: 5 }} {...draw} />)}</LineChart>}
          </ResponsiveContainer>
          {empty && <p className="absolute inset-0 grid place-items-center text-sm text-muted"><span className="rounded-lg bg-card px-3 py-1.5">Nothing recorded in this period</span></p>}
        </div>
      )}
    </Card>
  );
}

/** Horizontal ranking. One hue, because length already carries the value. */
export function Ranking({ title, rows, empty }: { title: string; empty: string; rows: { key: string; label: ReactNode; value: number; extra: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <Card className="min-w-0 p-5">
      <h2 className="mb-4 font-semibold">{title}</h2>
      {rows.length ? <ol className="space-y-3.5">{rows.map((r) => (
        <li key={r.key} className="text-sm">
          <div className="mb-1.5 flex items-center justify-between gap-3"><div className="min-w-0 flex-1 truncate">{r.label}</div><span className="shrink-0 text-muted"><span className="font-medium tabular-nums text-text">{num(r.value)}</span> {r.extra}</span></div>
          <div className="h-1.5 rounded-full bg-raised"><motion.div className="h-full origin-left rounded-full bg-[var(--chart-1)]" style={{ width: `${(100 * r.value) / max}%` }} initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 0.6, ease: [0.2, 0.8, 0.2, 1] }} /></div>
        </li>))}</ol> : <p className="py-6 text-center text-sm text-muted">{empty}</p>}
    </Card>
  );
}
