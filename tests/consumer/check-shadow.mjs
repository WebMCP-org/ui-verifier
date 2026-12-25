import assert from "node:assert/strict";

// Exercise the installed preview, including its real policy, on the already
// mounted native story. Keep the extra fixture out of the shipped example.
export async function checkShadowLayout(page) {
  const { broken, repaired } = await page.evaluate(async () => {
    const host = document.createElement("div");
    host.style.cssText = "display:block;width:240px";
    host.innerHTML = `
      <span slot="update" role="status">SensitiveStatusMessage</span>
      <input slot="hidden" placeholder="SensitiveFilter" style="width:8px">
      <span slot="label">SensitiveAlertMessage</span>`;
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `
      <div style="overflow:hidden;width:14px"><slot name="update"></slot></div>
      <div style="overflow:hidden;width:16px" role="alert"><slot name="label"></slot></div>
      <div aria-hidden="true"><slot name="hidden"></slot></div>
      <div inert></div>
      <div><div style="width:4000px;height:10px"></div></div>`;
    const inert = root.querySelector("[inert]").attachShadow({ mode: "open" });
    inert.innerHTML = '<input placeholder="SensitiveSearch" style="width:8px">';
    const status = document.createElement("div");
    status.style.cssText = "overflow:hidden;width:12px";
    status.attachShadow({ mode: "open" }).innerHTML =
      '<span role="status">SensitiveDeliveryMessage</span>';
    root.append(status);
    document.body.append(host);
    async function observe() {
      const report = await window.__uiVerifier.verify(crypto.randomUUID());
      return Object.fromEntries(
        report.findings
          .filter((item) => ["LY01", "LY03", "LY06"].includes(item.ruleId))
          .map((item) => [item.ruleId, item]),
      );
    }
    try {
      const broken = await observe();
      for (const element of root.querySelectorAll("[style]")) element.style.width = "220px";
      root.querySelector("[aria-hidden]").removeAttribute("aria-hidden");
      const repaired = await observe();
      return { broken, repaired };
    } finally {
      host.remove();
    }
  });
  assert.equal(broken.LY01.outcome, "fail");
  assert.ok(broken.LY01.witness.overflow.some((path) => path.includes("::shadow")));
  assert.equal(broken.LY06.outcome, "fail");
  assert.equal(broken.LY06.coverage.affected, 3);
  assert.equal(broken.LY03.coverage.affected, 0);
  assert.equal(repaired.LY01.outcome, "pass");
  assert.equal(repaired.LY06.coverage.affected, 0);
  // Exposing just one of the narrow inputs must now trigger the input check.
  assert.equal(repaired.LY03.coverage.affected, 1);
  assert.doesNotMatch(JSON.stringify({ broken, repaired }), /Sensitive/);
}
