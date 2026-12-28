import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { Wizard } from "@/lib/types";
import { previewGraph } from "@/features/preview-graph";
import { ConversationPreview, trace, walk } from "./preview";

const w: Wizard = {
  trigger: "comment", media_scope: "all", media_ids: [], match: "whole_word", keywords: ["PROMPT"], excluded: [], public_reply_enabled: true, public_replies: ["Check your DM!"], opening_text: "Hello", opening_button: "GET PROMPT", opening_fallback: "Reply GET",
  opening_keywords: ["GET"], require_follow: true, follow_text: "Please follow", follow_button: "FOLLOW NOW", verify_button: "I HAVE FOLLOWED", retry_text: "Still not following", retry_button: "CHECK AGAIN", unknown_text: "Try later", unknown_button: "RETRY", max_verify_attempts: 5,
  resource_id: "r", resource_text: "Here it is", resource_button: "DOWNLOAD", collect_lead: false, lead_consent_text: "", lead_prompt_text: "",
};
const texts = (x: Wizard, s: Parameters<typeof walk>[1]) => walk(previewGraph(x), s).map((b) => b.text);

describe("conversation preview", () => {
  it("sends the resource to a follower without asking to follow", () => { const t = texts(w, "follower"); expect(t).toContain("Here it is"); expect(t).not.toContain("Please follow"); });
  it("asks first, then sends after a confirmed follow", () => { const t = texts(w, "new"); expect(t.indexOf("Please follow")).toBeGreaterThan(-1); expect(t.indexOf("Here it is")).toBeGreaterThan(t.indexOf("Please follow")); });
  it.each(["never", "error"] as const)("never sends the resource when the check is %s", (s) => expect(texts(w, s)).not.toContain("Here it is"));
  it("skips the check when following is optional", () => expect(texts({ ...w, require_follow: false }, "never")).toContain("Here it is"));
  it("starts a DM automation without a private reply", () => expect(texts({ ...w, trigger: "dm" }, "follower")).not.toContain("Hello"));
  it("follows the branch that Instagram's answer opens", () => {
    const g = previewGraph(w), path = trace(g, "never").path, type = (id: string) => g.nodes.find((n) => n.id === id)?.type;
    expect(path[0].handle).toBe("out");
    expect(path.filter((h) => type(h.node) === "action.verify_follower").every((h) => h.handle === "not_following" || h.handle === null || h.handle === "limit")).toBe(true);
    expect(path.some((h) => type(h.node) === "action.send_resource")).toBe(false);
    expect(trace(g, "follower").path.at(-1)).toMatchObject({ handle: null });
  });
  it("switches between people", async () => {
    render(<ConversationPreview graph={previewGraph(w)} />);
    expect(screen.getByText("Here it is")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Never" }));
    expect(screen.queryByText("Here it is")).not.toBeInTheDocument();
    expect(screen.getAllByText("Still not following").length).toBeGreaterThan(0);
  });
});
