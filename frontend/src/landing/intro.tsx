import { motion } from "framer-motion";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";

const NODES: [number, number, number][] = [[60, 90, 5], [40, 210, 4], [130, 262, 5], [262, 268, 4], [352, 196, 5], [340, 92, 4], [214, 40, 5], [120, 48, 3.5]];
const CENTER = [200, 158];

/** About 2.6 seconds: contacts appear, signals run in, the lock closes around them and opens again. Any key or tap skips it. */
export function Intro({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 2650), k = () => onDone();
    window.addEventListener("keydown", k);
    return () => { clearTimeout(t); window.removeEventListener("keydown", k); };
  }, [onDone]);
  const ease = [0.2, 0.8, 0.2, 1] as const;
  return (
    <motion.div data-testid="intro" className="fixed inset-0 z-[100] grid place-items-center bg-[#070809]" onClick={onDone} exit={{ opacity: 0 }} transition={{ duration: 0.45 }}>
      <motion.svg viewBox="0 0 400 320" className="w-[min(40rem,92vw)]" aria-hidden exit={{ scale: 1.25, opacity: 0 }} transition={{ duration: 0.45, ease }}>
        <defs><linearGradient id="intro-metal" x1="120" y1="80" x2="280" y2="240" gradientUnits="userSpaceOnUse"><stop stopColor="#F4D58D" /><stop offset=".5" stopColor="#D4AF37" /><stop offset="1" stopColor="#B87333" /></linearGradient>
          <linearGradient id="intro-sheen" x1="0" x2="1"><stop stopColor="#fff" stopOpacity="0" /><stop offset=".5" stopColor="#fff" stopOpacity=".75" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient>
          <mask id="intro-mask"><g fill="none" stroke="#fff" strokeLinecap="round"><path strokeWidth="15" d="M251.6 121.2A63.5 63.5 0 1 0 251.6 194.8" /><path strokeWidth="13" d="M226 137A33.5 33.5 0 1 0 226 179" /></g></mask></defs>
        {NODES.map(([x, y], i) => <motion.line key={i} x1={x} y1={y} x2={CENTER[0]} y2={CENTER[1]} stroke="#B87333" strokeWidth="1" initial={{ pathLength: 0, opacity: 0 }} animate={{ pathLength: 1, opacity: [0, 0.8, 0.8, 0] }} transition={{ duration: 1.25, delay: 0.25 + i * 0.035, ease, times: [0, 0.2, 0.7, 1] }} />)}
        {NODES.map(([x, y, r], i) => <motion.circle key={i} cx={x} cy={y} r={r} fill={i % 2 ? "#969CA8" : "#F4D58D"} initial={{ scale: 0, opacity: 0 }} animate={{ scale: 1, opacity: [0, 1, 1, 0.25] }} transition={{ duration: 1.7, delay: i * 0.045, ease }} />)}
        <motion.g initial={{ rotate: -200, opacity: 0 }} animate={{ rotate: 0, opacity: 1 }} transition={{ duration: 1.15, delay: 0.7, ease }} style={{ transformBox: "view-box", transformOrigin: "50% 49.4%" }}><path d="M251.6 121.2A63.5 63.5 0 1 0 251.6 194.8" fill="none" stroke="url(#intro-metal)" strokeWidth="15" strokeLinecap="round" /></motion.g>
        <motion.g initial={{ rotate: 240, opacity: 0 }} animate={{ rotate: 0, opacity: 1 }} transition={{ duration: 1.15, delay: 0.78, ease }} style={{ transformBox: "view-box", transformOrigin: "50% 49.4%" }}><path d="M226 137A33.5 33.5 0 1 0 226 179" fill="none" stroke="url(#intro-metal)" strokeWidth="13" strokeLinecap="round" /></motion.g>
        <motion.circle cx="200" cy="158" r="12" fill="#F5F5F7" initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 1, type: "spring", stiffness: 260, damping: 18 }} />
        <motion.circle cy="158" r="10" fill="#F4D58D" initial={{ cx: 200, opacity: 0 }} animate={{ cx: 268, opacity: 1 }} transition={{ delay: 1.75, duration: 0.45, ease }} />
        <g mask="url(#intro-mask)"><motion.rect y="60" width="60" height="200" fill="url(#intro-sheen)" initial={{ x: 60 }} animate={{ x: 320 }} transition={{ delay: 1.75, duration: 0.7, ease: "easeInOut" }} /></g>
        <motion.text x="200" y="286" textAnchor="middle" fill="#F5F5F7" fontSize="30" fontWeight="600" letterSpacing="-0.8" style={{ fontFamily: "var(--font-sans)" }} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1.55, duration: 0.5, ease }}>AutoBot</motion.text>
      </motion.svg>
      <Button className="absolute bottom-8 right-8 border-[#323841] bg-transparent text-[#f5f5f7] hover:bg-[#15181d]" onClick={onDone}>Skip intro</Button>
    </motion.div>
  );
}
