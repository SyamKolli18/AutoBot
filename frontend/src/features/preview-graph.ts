import type { Graph, Wizard } from "@/lib/types";

/** Client copy of the wizard's flow, only used to draw the live preview. The server builds the real one. */
export function previewGraph(w: Wizard): Graph {
  const nodes: Graph["nodes"] = [], edges: Graph["edges"] = [];
  const add = (id: string, type: string, config: Record<string, any> = {}) => nodes.push({ id, type, config, position: { x: 0, y: 0 } });
  const link = (source: string, target: string, sourceHandle = "out") => edges.push({ source, target, sourceHandle });
  let last = "t", handle = "out";
  add("t", { comment: "trigger.comment", dm: "trigger.dm_keyword", story: "trigger.story_reply" }[w.trigger], { match: w.match, keywords: w.keywords });
  if (w.trigger === "comment") {
    add("o", "action.private_reply", { text: w.opening_text, button_label: w.opening_button }); link("t", "o");
    add("p", "action.public_reply", { enabled: w.public_reply_enabled, variations: w.public_replies }); link("o", "p");
    add("w", "action.wait_interaction", { accept_keywords: w.opening_keywords }); link("p", "w");
    last = "w"; handle = "interaction";
  }
  if (w.collect_lead) {
    add("c", "action.show_buttons", { text: w.lead_consent_text, buttons: [{ id: "yes", type: "postback", title: "YES, I AGREE" }, { id: "no", type: "postback", title: "NO THANKS" }] }); link(last, "c", handle);
    add("q", "action.send_message", { text: w.lead_prompt_text }); link("c", "q", "btn:yes");
    add("a", "action.wait_interaction", { accept_any_text: true }); link("q", "a");
    last = "a"; handle = "interaction";
  }
  add("r", "action.send_resource", { text: w.resource_text, button_label: w.resource_button });
  if (w.require_follow) {
    add("v", "action.verify_follower"); link(last, "v", handle);
    add("f", "action.request_follow", { text: w.follow_text, follow_label: w.follow_button, verify_label: w.verify_button });
    add("v2", "action.verify_follower");
    add("f2", "action.request_follow", { text: w.retry_text, follow_label: w.follow_button, verify_label: w.retry_button });
    add("u", "action.show_buttons", { text: w.unknown_text, buttons: [{ id: "retry", type: "postback", title: w.unknown_button }] });
    link("v", "r", "following"); link("v", "f", "not_following"); link("v", "u", "unknown"); link("f", "v2", "verify"); link("v2", "r", "following"); link("v2", "f2", "not_following"); link("v2", "u", "unknown"); link("f2", "v2", "verify"); link("u", "v", "btn:retry");
  } else link(last, "r", handle);
  return { nodes, edges };
}
