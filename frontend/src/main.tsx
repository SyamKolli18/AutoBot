import { QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "framer-motion";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { Toaster } from "sonner";
import { App } from "./app";
import { ConfirmProvider, TipProvider } from "./components/ui/overlay";
import "./index.css";
import { queryClient } from "./lib/api";
import { usePrefs } from "./lib/prefs";
import { SessionProvider } from "./lib/session";

const router = createBrowserRouter([{ path: "*", element: <SessionProvider><App /></SessionProvider> }]);

function Motion({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion={usePrefs().calm ? "always" : "never"}>{children}</MotionConfig>;
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <Motion>
      <TipProvider delayDuration={300}>
        <ConfirmProvider>
          <RouterProvider router={router} />
          <Toaster position="bottom-right" toastOptions={{ style: { background: "var(--raised)", color: "var(--text)", border: "1px solid var(--line-strong)", borderRadius: "12px", boxShadow: "var(--shadow-pop)", fontFamily: "var(--font-sans)" } }} />
        </ConfirmProvider>
      </TipProvider>
    </Motion>
  </QueryClientProvider>,
);
