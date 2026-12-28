import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { usePrefs } from "@/lib/prefs";
import { cn } from "@/lib/utils";
import type { SceneProps, Stage } from "./core-scene";

const Scene = lazy(() => import("./core-scene"));

let supported: boolean | null = null;
/** Browsers can draw 3D on the processor alone. That works, but freezes the page, and they do not always say so. */
export const isSoftware = (renderer: string) => /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer);
/** A real GPU context is needed. Asking costs one, so it is asked once and given back. */
function webgl() {
  if (supported !== null) return supported;
  try {
    const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    const info = gl?.getExtension("WEBGL_debug_renderer_info");
    supported = !!gl && !isSoftware(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch { supported = false; }
  return supported;
}

class Guard extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

/** Shows the 3D scene when the device can draw it, and a still picture of the same scene when it cannot, or when motion is unwanted. */
export function CoreStage({ mode, progress, onStage, className }: { mode: SceneProps["mode"]; progress?: RefObject<number>; onStage?: (s: Stage) => void; className?: string }) {
  const { light, calm } = usePrefs();
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(true);
  const [awake, setAwake] = useState(!document.hidden);
  const [ready, setReady] = useState(false);
  const [slow, setSlow] = useState(false);
  const live = !calm && !slow && webgl();
  useEffect(() => {
    const o = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { rootMargin: "80px" });
    if (box.current) o.observe(box.current);
    const v = () => setAwake(!document.hidden);
    document.addEventListener("visibilitychange", v);
    return () => { o.disconnect(); document.removeEventListener("visibilitychange", v); };
  }, []);
  const still = <img src={`/brand/${mode === "core" ? "core" : "network"}-${light ? "light" : "dark"}.webp`} alt="" className={cn("absolute object-contain [mask-image:linear-gradient(90deg,transparent,black_18%,black_84%,transparent)]", mode === "core" ? "inset-0 size-full" : "inset-x-0 top-[6%] mx-auto h-[46%] w-full lg:inset-y-0 lg:left-auto lg:right-0 lg:h-full lg:w-[64%]")} />;
  return (
    <div ref={box} className={cn("overflow-hidden", className)} data-scene={live ? (ready ? "live" : "loading") : "still"} aria-hidden>
      {live ? (
        <Guard fallback={still}><Suspense fallback={null}>
          <div className={cn("absolute inset-0 transition-opacity duration-700", ready ? "opacity-100" : "opacity-0")}><Scene key={String(light)} mode={mode} progress={progress} onStage={onStage} light={light} visible={seen && awake} onReady={() => setReady(true)} onSlow={() => { supported = false; setSlow(true); }} /></div>
        </Suspense></Guard>
      ) : still}
    </div>
  );
}
