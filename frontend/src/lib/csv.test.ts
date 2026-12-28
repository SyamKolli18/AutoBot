import { expect, it } from "vitest";
import { toCsv } from "./csv";

it("quotes text and disarms formulas, but leaves numbers alone", () => {
  expect(toCsv([["a,b", 'say "hi"', 3], ["=HYPERLINK(1)", "+1", -2], [null, "line\nbreak", undefined]])).toBe('\ufeff"a,b","say ""hi""",3\r\n\'=HYPERLINK(1),\'+1,-2\r\n,"line\nbreak",\r\n');
});
