import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, ArrowUpRight, Copy, KeyRound, LockKeyhole, Menu as MenuIcon, Moon, ScrollText, ShieldCheck, Sun, Webhook } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Wordmark } from "@/components/brand";
import { Funnel } from "@/components/funnel";
import { LockDial, type LockState } from "@/components/lock-dial";
import { Button } from "@/components/ui/button";
import { Segmented, Skeleton } from "@/components/ui/display";
import { Drawer } from "@/components/ui/overlay";
import { usePrefs, useTheme } from "@/lib/prefs";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";
import { CoreStage } from "@/three/stage";
import type { Stage } from "@/three/core-scene";
import { Demo } from "./demo";
import { Intro } from "./intro";

export const REPO = "https://github.com/SyamKolli18/AutoBot";
const FlowShowcase = lazy(() => import("./flow-showcase"));
const LINKS = [["#features", "Features"], ["#how", "How It Works"], ["#technology", "Technology"]];
const STORY = [
  ["Comment", "Someone writes a keyword", "A comment like “PROMPT” under your Reel starts everything. Whole words or parts of them, in English, Telugu or emoji."],
  ["Automation", "One workflow answers", "AutoBot picks the automation by your own rules, replies to the comment and opens a DM with a button."],
  ["Verification", "The lock asks Instagram", "The rings only line up after Instagram confirms the follow. A tap, a claim or a failed request keeps them shut."],
  ["Message", "The message leaves once", "Every message is saved before it is sent, so a restart or a repeated webhook does not send it again."],
  ["Delivery", "The resource arrives", "The person gets the link or the file. You see who received it, and an estimate of who opened it."],
];
const introWanted = (calm: boolean) => { try { return !calm && !localStorage.getItem("vf-intro"); } catch { return false; } };

function Reveal({ children, className, delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  if (usePrefs().calm) return <div className={className}>{children}</div>;
  return <motion.div className={className} initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: "-80px" }} transition={{ duration: 0.6, delay, ease: [0.2, 0.8, 0.2, 1] }}>{children}</motion.div>;
}
const Head = ({ title, children, className }: { title: string; children: ReactNode; className?: string }) => <Reveal className={cn("mb-10 max-w-2xl sm:mb-14", className)}><h2 className="text-[clamp(1.9rem,4vw,3rem)] font-semibold leading-[1.06] tracking-[-0.035em]">{title}</h2><p className="mt-4 text-lg text-muted">{children}</p></Reveal>;
const Wrap = ({ id, children, className }: { id?: string; children: ReactNode; className?: string }) => <section id={id} className={cn("mx-auto w-full max-w-[80rem] scroll-mt-20 px-5 py-20 sm:px-8 sm:py-28", className)}>{children}</section>;

export function Landing() {
  const { calm } = usePrefs();
  const { phase } = useSession();
  const [intro, setIntro] = useState(() => introWanted(calm));
  const endIntro = useCallback(() => { setIntro(false); try { localStorage.setItem("vf-intro", "seen"); } catch { /* it may play again next time */ } }, []);
  const signIn = phase === "ready" ? ["/", "Open dashboard"] : ["/login", "Sign In"];
  return (
    <div className="min-h-full">
      <AnimatePresence>{intro && <Intro onDone={endIntro} />}</AnimatePresence>
      <TopBar signIn={signIn} />
      <main id="top">
        <Story />
        <Wrap id="demo">
          <Head title="Try it. Nothing leaves this page.">Play the person who comments. This demo follows the same rules as the real engine, but it runs in your browser and has no connection to Instagram or to anyone's data.</Head>
          <Reveal><Demo /></Reveal>
        </Wrap>
        <Lock />
        <Wrap id="features">
          <Head title="See the whole conversation as a map">Every automation is a flow you can read, change and play. Pick a person and watch which way they go.</Head>
          <WhenNear><Suspense fallback={<Skeleton className="h-[36rem]" />}><FlowShowcase /></Suspense></WhenNear>
        </Wrap>
        <Numbers />
        <Security />
        <Technology />
      </main>
      <footer className="border-t border-line"><div className="mx-auto flex max-w-[80rem] flex-wrap items-start justify-between gap-8 px-5 py-12 text-sm text-muted sm:px-8">
        <div className="max-w-md space-y-3"><Wordmark className="text-text" /><p>An independent project. Not affiliated with, endorsed by or sponsored by Instagram, Meta or ManyChat.</p></div>
        <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-3"><a href={REPO} className="hover:text-text">GitHub</a><a href={`${REPO}/tree/main/docs`} className="hover:text-text">Documentation</a><a href="/privacy" className="hover:text-text">Privacy</a>{!calm && <button type="button" onClick={() => setIntro(true)} className="hover:text-text">Replay intro</button>}<Link to={signIn[0]} className="hover:text-text">{signIn[1]}</Link></nav>
      </div></footer>
    </div>
  );
}

function TopBar({ signIn }: { signIn: string[] }) {
  const { light, toggle } = useTheme();
  const [solid, setSolid] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => { const f = () => setSolid(scrollY > 24); f(); window.addEventListener("scroll", f, { passive: true }); return () => window.removeEventListener("scroll", f); }, []);
  return (
    <header className={cn("fixed inset-x-0 top-0 z-40 border-b transition-colors duration-300", solid ? "border-line bg-bg" : "border-transparent")}>
      <div className="mx-auto flex h-16 max-w-[80rem] items-center gap-2 px-5 sm:px-8">
        <a href="#top" aria-label="AutoBot, to the top"><Wordmark /></a>
        <nav aria-label="Page" className="ml-8 hidden gap-1 text-sm lg:flex">{LINKS.map(([to, l]) => <a key={to} href={to} className="rounded-lg px-3 py-2 text-muted transition-colors hover:text-text">{l}</a>)}<a href={REPO} className="flex items-center gap-1 rounded-lg px-3 py-2 text-muted transition-colors hover:text-text">GitHub<ArrowUpRight className="size-3.5" aria-hidden /></a></nav>
        <div className="flex-1" />
        <Button variant="ghost" size="icon" aria-label={light ? "Use dark theme" : "Use light theme"} onClick={toggle}>{light ? <Moon /> : <Sun />}</Button>
        <Button asChild size="sm"><Link to={signIn[0]}>{signIn[1]}</Link></Button>
        <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu" onClick={() => setOpen(true)}><MenuIcon /></Button>
      </div>
      <Drawer open={open} onOpenChange={setOpen} title="Menu"><nav aria-label="Page" className="flex flex-col p-3 text-lg">{[...LINKS, [REPO, "GitHub"]].map(([to, l]) => <a key={to} href={to} onClick={() => setOpen(false)} className="rounded-lg px-3 py-3 hover:bg-raised">{l}</a>)}</nav></Drawer>
    </header>
  );
}

/** Hero and journey share one 3D scene that stays in place while the page scrolls normally. The scroll position moves its camera. */
function Story() {
  const box = useRef<HTMLDivElement>(null);
  const progress = useRef(0);
  const [stage, setStage] = useState<Stage>(0);
  const [reading, setReading] = useState(false);
  useEffect(() => {
    const blocks = [...box.current!.querySelectorAll<HTMLElement>("[data-block]")];
    let frame = 0;
    const measure = () => {
      frame = 0;
      const centers = blocks.map((b) => { const r = b.getBoundingClientRect(); return r.top + r.height / 2; }), y = innerHeight / 2;
      let i = centers.findIndex((c) => c > y);
      if (i === -1) i = centers.length;
      progress.current = i === 0 ? 0 : i === centers.length ? centers.length - 1 : i - 1 + (y - centers[i - 1]) / (centers[i] - centers[i - 1]);
      setReading(progress.current > 0.5);
      // The scene reports its own step. A still picture cannot, so the reading position decides.
      if (box.current?.querySelector("[data-scene=still]")) setStage(Math.max(0, Math.round(progress.current) - 1) as Stage);
    };
    const f = () => { frame ||= requestAnimationFrame(measure); };
    measure();
    window.addEventListener("scroll", f, { passive: true }); window.addEventListener("resize", f);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("scroll", f); window.removeEventListener("resize", f); };
  }, []);
  return (
    <div ref={box} className="relative">
      <div className="pointer-events-none sticky top-0 h-svh overflow-hidden">
        <CoreStage mode="story" progress={progress} onStage={setStage} className="pointer-events-auto absolute inset-0 touch-pan-y" />
        {/* Keeps the words readable wherever the scene passes behind them. */}
        <div className="absolute inset-0 bg-linear-to-t from-bg from-25% via-bg/75 via-45% to-transparent to-65% lg:bg-linear-to-r lg:from-bg lg:from-15% lg:via-bg/80 lg:via-38% lg:to-60%" />
        <div className="absolute inset-x-0 bottom-0 h-32 bg-linear-to-t from-bg to-transparent max-lg:hidden" />
        <ol aria-hidden className={cn("absolute inset-x-5 bottom-6 mx-auto flex max-w-[76rem] gap-2 text-xs transition-opacity duration-300 sm:gap-3 sm:text-sm", reading && "max-lg:opacity-0")}>
          {STORY.map(([name], i) => <li key={name} className="flex-1"><span className="block h-0.5 overflow-hidden rounded bg-line-strong"><span className={cn("block h-full origin-left bg-gold transition-transform duration-500", i <= stage ? "scale-x-100" : "scale-x-0")} /></span><span className={cn("mt-2 block transition-colors max-sm:text-[0.66rem]", i === stage ? "font-medium text-text" : "text-muted")}>{name}</span></li>)}
        </ol>
      </div>
      <div className="pointer-events-none relative -mt-[100svh]">
        <div data-block className="mx-auto flex h-svh max-w-[80rem] flex-col justify-end px-5 pb-24 sm:px-8 lg:justify-center lg:pb-10">
          <div className="pointer-events-auto max-w-[44rem]">
            <h1 className="whitespace-nowrap text-[clamp(2.1rem,5.3vw,4.7rem)] font-semibold leading-[1] tracking-[-0.05em]">Turn Conversations<br />Into Automation.</h1>
            <p className="mt-5 max-w-[31rem] text-[1.02rem] text-muted sm:mt-7 sm:text-lg">Build intelligent Instagram workflows, automate conversations and deliver resources through one powerful self-hosted platform.</p>
            <div className="mt-7 flex flex-wrap gap-3 sm:mt-9"><Button asChild variant="primary" size="lg"><a href="#demo">Explore Demo<ArrowRight /></a></Button><Button asChild size="lg" className="bg-bg"><a href={REPO}>View on GitHub</a></Button></div>
          </div>
        </div>
        <div id="how">{STORY.map(([name, title, text], i) => (
          <div key={name} data-block className="mx-auto flex h-[92svh] max-w-[80rem] flex-col justify-end px-5 pb-16 sm:px-8 lg:justify-center lg:pb-0">
            <Reveal className="max-w-[27rem]"><p className="mb-3 font-medium text-gold-ink">{i + 1}. {name}</p><h2 className="text-[clamp(1.85rem,3.6vw,2.9rem)] font-semibold leading-[1.05] tracking-[-0.035em]">{title}</h2><p className="mt-4 text-lg text-muted">{text}</p></Reveal>
          </div>))}</div>
      </div>
    </div>
  );
}

const ANSWERS: { value: LockState; label: string; title: string; text: string }[] = [
  { value: "open", label: "Yes", title: "The person gets the resource", text: "Instagram's own API says that they follow the account. The rings line up, and the resource goes out once." },
  { value: "locked", label: "No", title: "The person is asked to follow", text: "They can tap “I have followed” as often as they like. Each tap only asks Instagram again. It is never taken as proof." },
  { value: "unknown", label: "No answer", title: "The resource stays locked", text: "Instagram was busy, or the request failed. That is not a yes and not a no, so AutoBot says so and lets them try again." },
];
function Lock() {
  const [a, setA] = useState<LockState>("locked");
  const now = ANSWERS.find((x) => x.value === a)!;
  return (
    <div className="border-y border-line bg-sidebar"><Wrap className="grid items-center gap-12 *:min-w-0 lg:grid-cols-2">
      <Reveal><LockDial state={a} className="mx-auto size-[min(24rem,78vw)]" /></Reveal>
      <div><h2 className="text-[clamp(1.9rem,4vw,3rem)] font-semibold leading-[1.06] tracking-[-0.035em]">Do they follow? Only Instagram can say.</h2><p className="mb-8 mt-4 text-lg text-muted">There are three possible answers, and only one of them opens the lock.</p>
        <Segmented label="Answer from Instagram" value={a} onChange={setA} options={ANSWERS} />
        <motion.div key={a} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="mt-6 min-h-32 max-w-md" aria-live="polite"><h3 className="text-xl font-semibold">{now.title}</h3><p className="mt-2 text-muted">{now.text}</p></motion.div></div>
    </Wrap></div>
  );
}

function Numbers() {
  return (
    <Wrap className="grid items-center gap-12 *:min-w-0 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <Head title="Find the step where people leave" className="!mb-0">The dashboard counts what really happened, from the first comment to the opened link. Simulation and live numbers are stored apart and never mixed.</Head>
      <Reveal className="rounded-2xl border border-line bg-card p-6 shadow-card sm:p-8"><div className="mb-6 flex items-baseline justify-between gap-4"><h3 className="font-semibold">From comment to link</h3><span className="text-sm text-muted">Example numbers</span></div><Funnel steps={[["Matched comments", 480], ["Opening DMs sent", 462], ["People who replied", 351], ["Followers verified", 296], ["Resources sent", 291]]} /></Reveal>
    </Wrap>
  );
}

function Security() {
  const items: [ReactNode, string, string][] = [
    [<LockKeyhole />, "Encrypted at rest", "Tokens, messages, comments, links and files are stored with AES-256-GCM. Keys can be rotated."],
    [<KeyRound />, "One owner, two factors", "Argon2 passwords, authenticator codes, recovery codes, and a list of every signed-in device."],
    [<Webhook />, "Signed webhooks only", "Each delivery from Meta is checked against its signature before AutoBot reads it."],
    [<ScrollText />, "Honest limits", "Instagram messages are not end-to-end encrypted. Meta and your own server process them."],
  ];
  return (
    <div className="border-y border-line bg-sidebar"><Wrap id="security"><Head title="Your server, your keys, your data">AutoBot runs where you put it. It uses the official Instagram API and never asks for an Instagram password.</Head>
      <div className="grid gap-x-12 gap-y-10 sm:grid-cols-2">{items.map(([icon, t, x], i) => <Reveal key={t} delay={(i % 2) * 0.08} className="flex gap-5"><span className="mt-1 text-gold-ink [&_svg]:size-6 [&_svg]:stroke-[1.6]">{icon}</span><div><h3 className="text-lg font-semibold">{t}</h3><p className="mt-1.5 max-w-md text-muted">{x}</p></div></Reveal>)}</div></Wrap></div>
  );
}

const STACK = [["Backend", "Python 3.12, FastAPI, SQLAlchemy, Alembic"], ["Database and queue", "PostgreSQL, with no extra message broker"], ["Interface", "React 19, TypeScript, Tailwind CSS, React Flow"], ["3D and motion", "Three.js, React Three Fiber, Drei, Motion"], ["Tests", "Pytest, Vitest, Playwright, GitHub Actions"]];
const START = { windows: ["git clone https://github.com/SyamKolli18/AutoBot.git", "cd AutoBot", ".\\start.bat"], docker: ["git clone https://github.com/SyamKolli18/AutoBot.git", "cd AutoBot", "python scripts/generate_secrets.py", "docker compose up -d --build"] };
function Technology() {
  const [on, setOn] = useState<keyof typeof START>("windows");
  return (
    <Wrap id="technology"><div className="grid gap-14 *:min-w-0 lg:grid-cols-2">
      <div><Head title="Few parts, all of them known" className="!mb-8">One service and one database. You can read all of it on GitHub.</Head>
        <dl className="divide-y divide-line border-y border-line">{STACK.map(([k, v]) => <div key={k} className="grid gap-1 py-4 sm:grid-cols-[11rem_1fr]"><dt className="text-muted">{k}</dt><dd>{v}</dd></div>)}</dl></div>
      <Reveal className="flex flex-col"><h3 className="text-xl font-semibold">Run it yourself</h3><p className="mb-5 mt-2 text-muted">You need Python 3.12 and Node.js. PostgreSQL comes along for local use, and simulation works without an Instagram account.</p>
        <div className="mb-3 flex items-center justify-between gap-3"><Segmented label="System" value={on} onChange={setOn} options={[{ value: "windows", label: "Windows" }, { value: "docker", label: "Docker" }]} /><Button size="sm" variant="ghost" onClick={() => navigator.clipboard.writeText(START[on].join("\n")).then(() => toast.success("Copied."), () => toast.error("Copying is blocked by the browser."))}><Copy />Copy</Button></div>
        <pre className="overflow-x-auto rounded-2xl border border-line bg-card p-5 text-[0.84rem] leading-7 shadow-card">{START[on].map((l) => <code key={l} className="block"><span className="select-none text-faint">&gt; </span>{l}</code>)}</pre>
        <div className="mt-8 flex items-start gap-4 border-t border-line pt-6"><ShieldCheck className="mt-0.5 size-5 shrink-0 text-gold-ink" aria-hidden /><p className="text-muted">This is a beta. The full journey is verified in simulation, not yet with a real Instagram account.</p></div>
        <Button asChild variant="primary" size="lg" className="mt-6 w-fit"><a href={REPO}>View on GitHub<ArrowUpRight /></a></Button></Reveal>
    </div></Wrap>
  );
}

/** Mounts heavy parts shortly before they are seen. */
function WhenNear({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => { const o = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setNear(true); o.disconnect(); } }, { rootMargin: "500px" }); o.observe(ref.current!); return () => o.disconnect(); }, []);
  return <div ref={ref}>{near ? children : <Skeleton className="h-[36rem]" />}</div>;
}
