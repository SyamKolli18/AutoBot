import { expect, test } from "vitest";
import { isSoftware } from "./stage";

test("tells processors that imitate a graphics card from real ones", () => {
  for (const r of ["ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)", "llvmpipe (LLVM 17.0.6, 256 bits)", "ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)"]) expect(isSoftware(r)).toBe(true);
  for (const r of ["ANGLE (Intel, Intel(R) UHD Graphics (0x0000A78B) Direct3D11 vs_5_0 ps_5_0, D3D11)", "Apple GPU", "Adreno (TM) 740", "WebKit WebGL"]) expect(isSoftware(r)).toBe(false);
});
