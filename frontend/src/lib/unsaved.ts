import { useEffect, useRef } from "react";
import { useBlocker } from "react-router-dom";
import { useConfirm } from "@/components/ui/overlay";

/** Asks before unsaved changes are lost, inside the app and when the tab closes. */
export function useUnsaved(dirty: boolean) {
  const ref = useRef(dirty);
  ref.current = dirty;
  const confirm = useConfirm();
  const blocker = useBlocker(({ currentLocation, nextLocation }) => ref.current && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (blocker.state === "blocked") void confirm({ title: "Leave without saving?", body: "The changes since your last save will be lost.", confirm: "Leave without saving", danger: true }).then((ok) => (ok ? blocker.proceed() : blocker.reset()));
  }, [blocker, confirm]);
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (ref.current) e.preventDefault(); };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, []);
}
