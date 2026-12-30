import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Exercise the installed, browser-only reader in a blank page without a
// Storybook render, synthetic keyboard events or another bundling step.
export async function checkEditors(page) {
  const source = new URL(import.meta.resolve("@mcp-b/ui-verifier/behavior/editor"));
  const module = "data:text/javascript;base64," + readFileSync(source).toString("base64");
  const evidence = await page.evaluate(async (url) => {
    const { trackEditor, checkEditor } = await import(url);
    const results = {};
    function inspect(key, read, changed = true) {
      const trace = read(changed);
      const finding = checkEditor("Update total", trace);
      results[key] = { trace, finding };
    }
    for (const tag of ["input", "textarea", "div"]) {
      const control = document.createElement(tag);
      const rich = tag === "div";
      if (rich) {
        control.contentEditable = "true";
        control.innerHTML = "Private <b>draft</b>";
      } else control.value = "Private draft";
      document.body.replaceChildren(control);
      const find = () => document.querySelector(tag);
      inspect(tag + "/unfocused", trackEditor(find));
      control.focus();
      const select = (end) => {
        if (rich)
          document
            .getSelection()
            .setBaseAndExtent(control.lastChild.firstChild, end, control.firstChild, 2);
        else control.setSelectionRange(2, 8 + end, "backward");
      };
      select(3);
      const read = trackEditor(find);
      inspect(tag + "/unchanged", read);
      inspect(tag + "/not-delivered", read, false);
      select(1);
      inspect(tag + "/selection", read);
      select(3);
      control.blur();
      inspect(tag + "/blur", read);
      control.focus();
      if (rich) control.firstChild.textContent = "Changed ";
      else control.value = "Changed draft";
      select(3);
      inspect(tag + "/text", read);
      const beforeClone = trackEditor(find);
      control.replaceWith(control.cloneNode(true));
      find().focus();
      inspect(tag + "/clone", beforeClone);
    }
    const secret = document.createElement("input");
    secret.type = "password";
    secret.value = "Private";
    document.body.replaceChildren(secret);
    secret.focus();
    inspect(
      "password",
      trackEditor(() => secret),
    );
    return results;
  }, module);
  assert.doesNotMatch(JSON.stringify(evidence), /Private|Changed draft/);
  assert.equal(evidence.password.finding.outcome, "unknown");
  for (const tag of ["input", "textarea", "div"]) {
    const result = (name) => evidence[tag + "/" + name].finding;
    assert.equal(result("unchanged").outcome, "pass");
    assert.equal(result("unfocused").outcome, "unknown");
    assert.equal(result("not-delivered").outcome, "unknown");
    assert.equal(result("selection").witness.changed, "sameSelection");
    assert.equal(result("blur").witness.changed, "focused");
    assert.equal(result("text").witness.changed, "sameDraft");
    assert.equal(result("clone").witness.changed, "sameEditor");
  }
}
