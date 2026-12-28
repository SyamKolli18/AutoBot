import { describe, expect, it } from "vitest";
import { answered, asking, comment, start } from "./demo-engine";

const waiting = asking(comment(start, "PROMPT please"), "GET PROMPT");
describe("landing page demo", () => {
  it("only answers a whole keyword", () => {
    expect(comment(start, "Nice video!").lines).toHaveLength(0);
    expect(comment(start, "prompted").lines).toHaveLength(0);
    expect(comment(start, "send!").lines).toHaveLength(1);
  });
  it("opens one conversation per person", () => expect(comment(comment(start, "PROMPT"), "PROMPT").lines).toHaveLength(1));
  it("delivers after a confirmed follow", () => expect(answered(waiting, "FOLLOWING")).toMatchObject({ delivered: true, lock: "open" }));
  it.each(["NOT_FOLLOWING", "UNKNOWN"] as const)("never delivers when Instagram answers %s, however often the button is tapped", (a) => {
    let d = answered(waiting, a);
    for (let i = 0; i < 3; i++) d = answered(asking(d, "I HAVE FOLLOWED"), a);
    expect(d.delivered).toBe(false); expect(d.lock).not.toBe("open");
    expect(d.lines.some((l) => l.buttons?.some((b) => b.act === "open"))).toBe(false);
  });
});
