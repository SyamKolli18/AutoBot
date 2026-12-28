import type { LockState } from "@/components/lock-dial";

/** What the pretend Instagram answers when it is asked about the follow. */
export type Answer = "FOLLOWING" | "NOT_FOLLOWING" | "UNKNOWN";
export type Line = { id: number; from: "bot" | "person"; text: string; buttons?: { title: string; act: "get" | "follow" | "check" | "open" }[] };
export type Demo = { lines: Line[]; comments: { id: number; text: string; matched: boolean }[]; step: 0 | 1 | 2 | 3 | 4 | 5; lock: LockState; delivered: boolean; note: string };

export const KEYWORDS = ["PROMPT", "SEND"];
export const start: Demo = { lines: [], comments: [], step: 0, lock: "locked", delivered: false, note: "Waiting for a comment." };
const matches = (text: string) => KEYWORDS.some((k) => new RegExp(`(^|\\W)${k}($|\\W)`, "i").test(text));
const add = (d: Demo, ...lines: Omit<Line, "id">[]): Line[] => [...d.lines, ...lines.map((l, i) => ({ ...l, id: d.lines.length + i }))];

/** The same rules as the real engine, for one conversation that only exists in this browser tab. */
export function comment(d: Demo, text: string): Demo {
  const matched = matches(text), comments = [...d.comments, { id: d.comments.length, text, matched }];
  if (!matched) return { ...d, comments, note: "No keyword in that comment, so nothing is sent." };
  if (d.step > 0) return { ...d, comments, note: "This person already has an open conversation. No second message." };
  return { ...d, comments, step: 2, note: "Keyword found. One private reply is sent.", lines: add(d, { from: "bot", text: "Hey! 👋 Thanks for your comment. Tap below and I'll send you the prompt pack.", buttons: [{ title: "GET PROMPT", act: "get" }] }) };
}
export const asking = (d: Demo, tapped: string): Demo => ({ ...d, step: 3, lock: "checking", note: "Asking Instagram whether this person follows the account.", lines: add(d, { from: "person", text: tapped }) });
export function answered(d: Demo, a: Answer): Demo {
  if (a === "FOLLOWING") return { ...d, step: 5, lock: "open", delivered: true, note: "Instagram confirmed the follow. The resource is sent once.", lines: add(d, { from: "bot", text: "Thanks for following! Here is your prompt pack.", buttons: [{ title: "OPEN PROMPT ↗", act: "open" }] }) };
  if (a === "UNKNOWN") return { ...d, step: 3, lock: "unknown", note: "Instagram did not answer. That is not a yes, so the resource stays locked.", lines: add(d, { from: "bot", text: "I couldn't check that right now. Please try again in a moment.", buttons: [{ title: "TRY AGAIN", act: "check" }] }) };
  return { ...d, step: 3, lock: "locked", note: "Instagram says no. Tapping the button again changes nothing until the person really follows.", lines: add(d, { from: "bot", text: "Almost there! Follow the account to unlock it, then tap below.", buttons: [{ title: "FOLLOW ↗", act: "follow" }, { title: "I HAVE FOLLOWED", act: "check" }] }) };
}
