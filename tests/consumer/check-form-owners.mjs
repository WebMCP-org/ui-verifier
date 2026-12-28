import assert from "node:assert/strict";
import { checkFormOwner } from "@mcp-b/ui-verifier/browser/controls";

export async function checkFormOwners(context) {
  const page = await context.newPage();
  try {
    await page.setContent(`<form id="checkout">
      <input name="elements" value="private">
      <select></select><input type="image"><textarea></textarea>
      <button form="missing"></button><div role="button"></div>
    </form>
    <button form="checkout"></button>`);
    const host = await page.locator("form").elementHandle();
    const result = (selector) => page.locator(selector).evaluate(checkFormOwner, host);
    for (const query of [
      "[name=elements]",
      "select",
      "[type=image]",
      "textarea",
      "[form=checkout]",
    ])
      assert.deepEqual(await result(query), { outcome: "pass" });
    assert.equal((await result("[role=button]")).outcome, "unknown");
    assert.equal((await result("[form=missing]")).outcome, "fail");

    // The HTML parser may discard a nested form. Frameworks can insert one via the DOM.
    await page.locator("textarea").evaluate((field) => {
      const other = field.ownerDocument.createElement("form");
      field.replaceWith(other);
      other.append(field);
      field.value = "private";
    });
    const nested = await result("textarea");
    assert.equal(nested.outcome, "fail");
    assert.doesNotMatch(nested.reason, /private|checkout/);
    await page.locator("textarea").evaluate((field) => field.setAttribute("form", "checkout"));
    assert.deepEqual(await result("textarea"), { outcome: "pass" });
    await host.dispose();
  } finally {
    await page.close();
  }
}
