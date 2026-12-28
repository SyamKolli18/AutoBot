import { lazy, Suspense } from "react";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Shell } from "./components/shell";
import { Button } from "./components/ui/button";
import { Empty, ErrorState, SkeletonRows } from "./components/ui/display";
import { useSession } from "./lib/session";

const Landing = lazy(async () => ({ default: (await import("./landing/landing")).Landing }));
const AuthPages = lazy(async () => ({ default: (await import("./pages/auth")).AuthPages }));
const page = (load: () => Promise<Record<string, any>>, name: string) => {
  const C = lazy(async () => ({ default: (await load())[name] }));
  return <Suspense fallback={<SkeletonRows />}><C /></Suspense>;
};

const Blank = <div className="h-full" />;
const landing = <Suspense fallback={Blank}><Landing /></Suspense>;

// Built once. Inside App each navigation would create new lazy pages, and the page would never finish updating.
const routes = (
  <Routes>
    <Route element={<Shell />}>
      <Route index element={page(() => import("./pages/dashboard"), "Dashboard")} />
      <Route path="automations" element={page(() => import("./pages/automations"), "Automations")} />
      <Route path="automations/new" element={page(() => import("./pages/automation-new"), "NewAutomation")} />
      <Route path="automations/:id" element={page(() => import("./pages/automation-wizard"), "WizardPage")} />
      <Route path="automations/:id/flow" element={page(() => import("./features/flow/builder"), "FlowBuilder")} />
      <Route path="flow" element={page(() => import("./pages/automations"), "FlowIndex")} />
      <Route path="accounts" element={page(() => import("./pages/accounts"), "Accounts")} />
      <Route path="media" element={page(() => import("./pages/media"), "MediaPage")} />
      <Route path="inbox" element={page(() => import("./pages/inbox"), "InboxPage")} />
      <Route path="contacts" element={page(() => import("./pages/contacts"), "Contacts")} />
      <Route path="resources" element={page(() => import("./pages/resources"), "Resources")} />
      <Route path="analytics" element={page(() => import("./pages/dashboard"), "Analytics")} />
      <Route path="activity" element={page(() => import("./pages/activity"), "ActivityPage")} />
      <Route path="health" element={page(() => import("./pages/health"), "Health")} />
      <Route path="settings" element={page(() => import("./pages/settings"), "SettingsPage")} />
      <Route path="simulator" element={page(() => import("./pages/simulator"), "Simulator")} />
      <Route path="login" element={<Navigate to="/" replace />} />
      <Route path="*" element={<Empty title="This page does not exist" body="The address may be old or mistyped."><Button asChild variant="primary"><Link to="/">Go to the dashboard</Link></Button></Empty>} />
    </Route>
  </Routes>
);

export function App() {
  const { phase, error, reload } = useSession();
  const { pathname } = useLocation();
  if (pathname === "/welcome") return landing;
  if (phase === "loading") return Blank;
  if (phase === "offline") return <div className="mx-auto max-w-lg p-10"><ErrorState error={new Error(error ?? "")} retry={reload} /></div>;
  // Signed out: the public page lives at the root. Every other address asks for the sign-in and then opens.
  if (phase === "login" && pathname === "/") return landing;
  if (phase !== "ready") return <Suspense fallback={Blank}><AuthPages /></Suspense>;
  return routes;
}
