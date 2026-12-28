import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ConfirmProvider, useConfirm } from "./overlay";
import { Chips, Field, Input, Switch } from "./form";

function Keywords() { const [v, set] = useState(["PROMPT"]); return <Field label="Keywords"><Chips value={v} onChange={set} /></Field>; }

describe("form controls", () => {
  it("adds, deduplicates and removes keywords, including Telugu and emoji", async () => {
    render(<Keywords />);
    await userEvent.type(screen.getByLabelText("Keywords"), "AI{Enter}PROMPT{Enter}లింక్,🔥{Enter}");
    for (const k of ["AI", "PROMPT", "లింక్", "🔥"]) expect(screen.getByRole("button", { name: `Remove ${k}` })).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(4);
    await userEvent.click(screen.getByRole("button", { name: "Remove AI" }));
    expect(screen.queryByText("AI")).not.toBeInTheDocument();
  });
  it("connects errors to their field", () => {
    render(<Field label="Email" error="Enter a valid email address"><Input /></Field>);
    expect(screen.getByLabelText("Email")).toBeInvalid();
    expect(screen.getByLabelText("Email")).toHaveAccessibleDescription("Enter a valid email address");
  });
  it("toggles a switch by its label", async () => {
    const on = vi.fn();
    render(<Switch label="Require a follow" checked={false} onChange={on} />);
    await userEvent.click(screen.getByText("Require a follow"));
    expect(on).toHaveBeenCalledWith(true);
  });
  it("only confirms when the person agrees", async () => {
    const answers: boolean[] = [];
    const Ask = () => { const confirm = useConfirm(); return <button onClick={async () => answers.push(await confirm({ title: "Delete?", body: "Gone for good", confirm: "Delete" }))}>open</button>; };
    render(<ConfirmProvider><Ask /></ConfirmProvider>);
    await userEvent.click(screen.getByText("open")); await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(screen.getByText("open")); await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(answers).toEqual([false, true]);
  });
});
