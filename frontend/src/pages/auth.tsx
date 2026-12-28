import { zodResolver } from "@hookform/resolvers/zod";
import { useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Logo } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/display";
import { Field, Input } from "@/components/ui/form";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";

const setupSchema = z.object({
  setup_token: z.string().trim().min(1, "Enter the setup token"), display_name: z.string().trim().min(1, "Enter your name"), email: z.email("Enter a valid email address"),
  password: z.string().min(12, "Use at least 12 characters"), repeat: z.string(),
}).refine((v) => v.password === v.repeat, { path: ["repeat"], message: "The passwords do not match" });
const loginSchema = z.object({ email: z.string().trim().min(1, "Enter your email address"), password: z.string().min(1, "Enter your password") });
const codeSchema = z.object({ code: z.string().trim().min(6, "Enter the 6-digit code or a recovery code") });

export function AuthPages() {
  const { phase } = useSession();
  return (
    <main className="grid min-h-full place-items-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-3"><Logo className="size-12" /><div><p className="font-display text-2xl font-semibold leading-tight">VictorFlow</p><p className="text-sm text-muted">Automate. Connect. Grow.</p></div></div>
        {phase === "setup" ? <Setup /> : phase === "mfa" ? <Mfa /> : <Login />}
      </div>
    </main>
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
    <div><h1 className="text-xl font-semibold">{title}</h1><p className="mt-1 text-muted">{text}</p></div>
    {error && <ErrorState error={error} />}
    {children}
  </form>
);

function Setup() {
  const { error, submit } = useSubmit("/auth/setup");
  const f = useForm({ resolver: zodResolver(setupSchema), defaultValues: { setup_token: "", display_name: "", email: "", password: "", repeat: "" } });
  const e = f.formState.errors;
  return (
    <Form title="Create the owner account" text="VictorFlow has one owner. There is no public sign-up." error={error} onSubmit={f.handleSubmit(({ repeat: _, ...v }) => submit(v))}>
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
