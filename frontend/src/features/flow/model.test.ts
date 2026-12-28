import { describe, expect, it } from "vitest";
import type { Graph } from "@/lib/types";
import { autoLayout, connect, copy, duplicate, handlesOf, logicOf, paste, prune, removeSelected, toFlow, toGraph } from "./model";

const graph: Graph = {
  nodes: [["t", "trigger.manual"], ["v", "action.verify_follower"], ["f", "action.request_follow"], ["e", "action.end"]].map(([id, type]) => ({ id, type, position: { x: 0, y: 0 }, config: { note: id } })),
  edges: [{ source: "t", sourceHandle: "out", target: "v" }, { source: "v", sourceHandle: "following", target: "e" }, { source: "v", sourceHandle: "not_following", target: "f" }, { source: "f", sourceHandle: "verify", target: "v" }],
};
const pick = (...ids: string[]) => { const s = toFlow(graph); return { ...s, nodes: s.nodes.map((n) => ({ ...n, selected: ids.includes(n.id) })) }; };

describe("flow model", () => {
  it("keeps the graph intact on a round trip", () => expect(toGraph(toFlow(graph))).toEqual(graph));
  it("ignores positions when comparing logic", () => {
    const moved = { ...graph, nodes: graph.nodes.map((n) => ({ ...n, position: { x: 9, y: 9 } })) };
    expect(logicOf(moved)).toBe(logicOf(graph));
    expect(logicOf({ ...graph, edges: [] })).not.toBe(logicOf(graph));
  });
  it("allows one connection per output", () => {
    const edges = connect(toFlow(graph).edges, "v", "following", "f");
    expect(edges.filter((e) => e.source === "v" && e.sourceHandle === "following").map((e) => e.target)).toEqual(["f"]);
    expect(edges).toHaveLength(4);
  });
  it("gives each reply button an output and drops connections of removed ones", () => {
    const buttons = [{ id: "a", type: "postback" }, { id: "b", type: "web_url" }];
    expect(handlesOf("action.show_buttons", { buttons }, [])).toEqual(["btn:a", "timeout"]);
    expect(handlesOf("action.show_buttons", { buttons: [buttons[1]] }, [])).toEqual(["out"]);
    expect(prune([{ id: "1", source: "x", sourceHandle: "btn:a", target: "y" }], "x", ["out"])).toEqual([]);
  });
  it("copies with new IDs and only the connections inside the selection", () => {
    const s = pick("v", "f");
    expect(copy(s)).toBe(2);
    const out = paste(s);
    expect(out.nodes).toHaveLength(6);
    expect(new Set(out.nodes.map((n) => n.id)).size).toBe(6);
    expect(out.edges).toHaveLength(6);
    expect(out.nodes.filter((n) => n.selected)).toHaveLength(2);
    out.nodes[4].data.config.note = "changed";
    expect(s.nodes[1].data.config.note).toBe("v");
  });
  it("duplicates and deletes the selection", () => {
    expect(duplicate(pick("e")).nodes).toHaveLength(5);
    expect(duplicate(pick())).toEqual(pick());
    const left = removeSelected(pick("v"));
    expect(left.nodes.map((n) => n.id)).toEqual(["t", "f", "e"]);
    expect(left.edges).toEqual([]);
  });
  it("lays out loops left to right without overlap", () => {
    const at = Object.fromEntries(autoLayout(toFlow(graph)).nodes.map((n) => [n.id, n.position]));
    expect(at.t.x).toBeLessThan(at.v.x);
    expect(at.v.x).toBeLessThan(at.f.x);
    expect(at.e.x).toBe(at.f.x);
    expect(Math.abs(at.e.y - at.f.y)).toBeGreaterThan(100);
  });
});
