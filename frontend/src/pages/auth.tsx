import { zodResolver } from "@hookform/resolvers/zod";
import { motion } from "framer-motion";
import { ArrowLeft } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { Link } from "react-router-dom";
import { z } from "zod";
import { Wordmark } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/display";
import { Field, Input } from "@/components/ui/form";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { CoreStage } from "@/three/stage";

const setupSchema = z.object({
  setup_token: z.string().trim().min(1, "Enter the setup token"), display_name: z.string().trim().min(1, "Enter your name"), email: z.email("Enter a valid email address"),
  password: z.string().min(12, "Use at least 12 characters"), repeat: z.string(),
}).refine((v) => v.password === v.repeat, { path: ["repeat"], message: "The passwords do not match" });
const loginSchema = z.object({ email: z.string().trim().min(1, "Enter your email address"), password: z.string().min(1, "Enter your password") });
const codeSchema = z.object({ code: z.string().trim().min(6, "Enter the 6-digit code or a recovery code") });

export function AuthPages() {
  const { phase } = useSession();
  return (
    <div className="grid min-h-full lg:grid-cols-[minmax(0,1.15fr)_minmax(27rem,1fr)]">
      <aside className="relative hidden overflow-hidden border-r border-line bg-sidebar lg:block">
        <CoreStage mode="core" className="absolute inset-0" />
        <div className="absolute inset-x-10 bottom-10 max-w-md"><p className="text-3xl font-semibold leading-tight tracking-[-0.035em]">Only a confirmed follow opens the lock.</p><p className="mt-3 text-muted">Everything you store here is encrypted with your own key, on your own server.</p></div>
      </aside>
      <main className="flex flex-col px-5 py-6 sm:px-10">
        <div className="flex items-center justify-between gap-4"><Link to="/welcome" aria-label="AutoBot, public page"><Wordmark /></Link>{phase === "login" && <Button asChild variant="ghost" size="sm"><Link to="/welcome"><ArrowLeft />Public page</Link></Button>}</div>
        <div className="grid flex-1 place-items-center py-10"><motion.div key={phase} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.32, ease: [0.2, 0.8, 0.2, 1] }} className="w-full max-w-sm">{phase === "setup" ? <Setup /> : phase === "mfa" ? <Mfa /> : <Login />}</motion.div></div>
      </main>
    </div>
  );
}

function useSubmit(path: string) {
  const { reload } = useSession();
  const [error, setError] = useState<Error | null>(null);
  const submit = async (body: unknown) => {
    setError(null);
    try { await api(path, { body }); await reload(); } catch (e) { setError(e as Error); }
  };
  return { error, submit };
}

const Form = ({ title, text, error, children, onSubmit }: { title: string; text: string; error: Error | null; children: ReactNode; onSubmit: () => void }) => (
  <form noValidate onSubmit={(e) => { e.preventDefault(); onSubmit(); }} className="space-y-4">
    <div><h1 className="text-[1.75rem] font-semibold tracking-[-0.03em]">{title}</h1><p className="mb-7 mt-1.5 text-muted">{text}</p></div>
    {error && <ErrorState error={error} />}
    {children}
  </form>
);

function Setup() {
  const { error, submit } = useSubmit("/auth/setup");
  const f = useForm({ resolver: zodResolver(setupSchema), defaultValues: { setup_token: "", display_name: "", email: "", password: "", repeat: "" } });
  const e = f.formState.errors;
  return (
    <Form title="Create the owner account" text="AutoBot has one owner. There is no public sign-up." error={error} onSubmit={f.handleSubmit(({ repeat: _, ...v }) => submit(v))}>
      <Field label="Setup token" hint="Copy SETUP_TOKEN from the .env file, or from your hosting dashboard." error={e.setup_token?.message}><Input autoComplete="off" spellCheck={false} {...f.register("setup_token")} /></Field>
      <Field label="Your name" error={e.display_name?.message}><Input autoComplete="name" {...f.register("display_name")} /></Field>
      <Field label="Email address" error={e.email?.message}><Input type="email" autoComplete="email" {...f.register("email")} /></Field>
      <Field label="Password" hint="At least 12 characters." error={e.password?.message}><Input type="password" autoComplete="new-password" {...f.register("password")} /></Field>
      <Field label="Repeat password" error={e.repeat?.message}><Input type="password" autoComplete="new-password" {...f.register("repeat")} /></Field>
      <Button type="submit" variant="primary" className="w-full" loading={f.formState.isSubmitting}>Create account</Button>
    </Form>
  );
}

function Login() {
  const { error, submit } = useSubmit("/auth/login");
  const f = useForm({ resolver: zodResolver(loginSchema), defaultValues: { email: "", password: "" } });
  const e = f.formState.errors;
  return (
    <Form title="Sign in" text="Use your owner account." error={error} onSubmit={f.handleSubmit(submit)}>
      <Field label="Email address" error={e.email?.message}><Input type="email" autoComplete="username" autoFocus {...f.register("email")} /></Field>
      <Field label="Password" error={e.password?.message}><Input type="password" autoComplete="current-password" {...f.register("password")} /></Field>
      <Button type="submit" variant="primary" className="w-full" loading={f.formState.isSubmitting}>Sign in</Button>
    </Form>
  );
}

function Mfa() {
  const { reload } = useSession();
  const { error, submit } = useSubmit("/auth/mfa");
  const f = useForm({ resolver: zodResolver(codeSchema), defaultValues: { code: "" } });
  return (
    <Form title="Two-factor code" text="Open your authenticator app, or use a recovery code." error={error} onSubmit={f.handleSubmit(submit)}>
      <Field label="Code" error={f.formState.errors.code?.message}><Input autoFocus autoComplete="one-time-code" spellCheck={false} {...f.register("code")} /></Field>
      <Button type="submit" variant="primary" className="w-full" loading={f.formState.isSubmitting}>Continue</Button>
      <Button variant="ghost" className="w-full" onClick={async () => { await api("/auth/logout", { method: "POST" }).catch(() => {}); await reload(); }}>Use another account</Button>
    </Form>
  );
}
