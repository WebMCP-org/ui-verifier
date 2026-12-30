import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkPressFocus, scanFocus } from "@mcp-b/ui-verifier/runner/keyboard";

// Keep the negative cases outside the public Orders inventory. Keyboard
// activation is a separate audit, never part of reading a story's snapshot.
export async function checkActivation(browser, directory) {
  const page = await browser.newPage();
  try {
    const check = async (html, outcome, options = {}) => {
      await page.setContent(html);
      const result = await checkPressFocus(page.locator("#trigger"), {
        settle: () => page.evaluate(() => new Promise(requestAnimationFrame)),
        ...options,
      });
      assert.equal(result.ruleId, "AX07");
      assert.equal(result.outcome, outcome, result.summary);
      return result.witness;
    };
    await check('<button id="trigger" disabled>Refresh</button>', "unknown");
    await check('<button id="trigger" onclick="this.disabled = true">Refresh</button>', "fail");
    await check('<button id="trigger" onclick="this.hidden = true">Cancel</button>', "fail", {
      key: "Space",
    });
    await check('<button id="trigger" onclick="this.remove()">Save</button>', "fail", {
      returnTo: page.locator("#other"),
    });
    await check(
      `<h2 tabindex="-1">Step 2</h2>
      <button id="trigger" onclick="this.remove(); setTimeout(() => document.querySelector('h2').focus(), 50)">Next</button>`,
      "pass",
      { settle: undefined, settleMs: 10 },
    );
    const early = await check(
      '<button id="trigger" onfocus="requestAnimationFrame(() => this.click())" onclick="this.remove()">Archive</button>',
      "fail",
      { settleMs: 10, settle: () => assert.fail("No key should follow a click on focus") },
    );
    assert.deepEqual(early, { clickBeforeKey: true, destination: "body" });
    const kept = await check(
      '<button id="trigger" onfocus="this.click()" onclick="this.textContent += 1">Toggle</button>',
      "unknown",
      { settleMs: 10 },
    );
    assert.equal(kept.destination, "trigger");
    assert.equal(await page.locator("#trigger").textContent(), "Toggle1");
    const transferred = await check(
      `<h2 tabindex="-1">Next</h2>
      <button id="trigger" onfocus="this.click()" onclick="this.remove(); setTimeout(() => document.querySelector('h2').focus(), 80)">Save</button>`,
      "unknown",
      { settle: undefined, settleMs: 10 },
    );
    assert.equal(transferred.destination, "other");
    const list = await check(
      `<div role="listbox" id="choices" tabindex="-1"></div>
      <button id="trigger" onclick="choices.focus()">Choose</button>`,
      "pass",
    );
    assert.equal(list.popup, undefined);
    const toast = await check(
      `<div aria-live="polite"><div id="notice" role="dialog" aria-modal="false" hidden>Saved</div></div>
      <button id="trigger" onclick="notice.hidden = false">Save</button>`,
      "pass",
    );
    assert.equal(toast.popup, undefined);
    const dialog = `<button id="trigger" onclick="panel.showModal()">Open</button>
      <dialog id="panel"><input type="text"><div role="listbox"></div></dialog>`;
    const closed = await check(dialog, "pass");
    assert.equal(closed.popup, "dialog");
    assert.equal(closed.escape.returned, true);
    const layered = (description = "hint", firstEscape = "hint.hidden = true") => `
      <button id="trigger" onclick="panel.hidden = false; closeButton.focus()">Show</button>
      <div id="panel" role="dialog" hidden
        onkeydown="if (event.key === 'Escape') {
          if (!hint.hidden) { ${firstEscape}; return; }
          panel.hidden = true; trigger.focus();
        }">
        <button id="closeButton" aria-describedby="${description}">Close</button>
        <span id="hint" role="tooltip">Close this view</span>
        <button id="second">Another</button>
      </div>`;
    const layeredEscape = await check(layered(), "pass");
    assert.equal(layeredEscape.tooltipDismissed, true);
    assert.equal(layeredEscape.escape.returned, true);
    await check(layered("unrelated"), "fail");
    await check(layered("hint", "hint.hidden = true; second.focus()"), "fail");
    await check(layered("hint", "void 0"), "fail");
    // Closing a tooltip on a new focus destination must leave focus there.
    await check(
      `<button id="trigger" onclick="this.remove(); expand.focus(); hint.showPopover()">Collapse</button>
      <button id="expand" aria-describedby="hint">Expand</button>
      <div role="tooltip" id="hint" popover>Expand the tree</div>`,
      "pass",
    );
    const popover = await check(
      `<button id="trigger" popovertarget="details">Show</button>
      <aside id="details" popover>Details</aside>`,
      "pass",
    );
    assert.equal(popover.popup, "popover");
    const menu = (onEscape, open = "") => `<section>
      <button id="trigger" onclick="portal.hidden=false; portal.focus(); ${open}">Open</button>
      <button id="other">Other</button></section>
      <aside role="menu" tabindex="-1" id="portal" hidden
        onkeydown="if (event.key === 'Escape') { ${onEscape} }"><button role="menuitem">Edit</button></aside>`;
    await check(menu(""), "fail");
    await check(menu(""), "pass", { escape: false });
    await check(menu("portal.hidden=true"), "fail");
    await check(menu("portal.hidden=true; other.focus()"), "fail");
    await check(menu("portal.hidden=true; trigger.focus()"), "pass");
    await check(
      menu("portal.hidden=true; trigger.focus()").replace('role="menuitem"', ""),
      "unknown",
    );
    const replaced = menu("portal.hidden=true; other.focus()", "this.remove()");
    await check(replaced, "unknown");
    await check(replaced, "pass", { returnTo: page.locator("#other") });
  } finally {
    await page.close();
  }
  await checkDiscovery();
  const played = await scanFocus(directory, {
    book: "shop",
    played: true,
    story: ["order--repaired"],
    selector: "button#increase",
    control: 1,
  });
  assert.equal(played.exitCode, 0, JSON.stringify(played.counts));
  assert.equal(played.book, "shop");
  assert.ok(played.revision);
  assert.equal(played.reports[0].environment.selector, "custom");
  assert.equal(played.reports[0].environment.play, "requested");
  assert.doesNotMatch(JSON.stringify(played), /button#increase/);
  await assert.rejects(scanFocus(directory, { book: "different" }), /inventory/);
  assert.equal(played.reports[0].environment.stage, "rendered");
}

async function checkDiscovery() {
  const root = mkdtempSync(join(tmpdir(), "activation-"));
  try {
    const entries = Object.fromEntries(
      [
        "list--a",
        "list--b",
        "empty",
        "broken",
        "clock",
        "requests",
        "effect",
        "reporter",
        "unconfirmed",
      ].map((id) => [id, { type: "story", id, title: id.split("--")[0] }]),
    );
    writeFileSync(join(root, "index.json"), JSON.stringify({ entries }));
    writeFileSync(
      join(root, "iframe.html"),
      `<!doctype html><main id="storybook-root"><section></section></main>
      <script>
        const id = new URLSearchParams(location.search).get("id");
        if (id === "broken") throw Error("private failure");
        if (["effect", "reporter", "unconfirmed"].includes(id)) {
          window.__uiVerifier = {
            storyId: id, stage: "initial", completed: id === "effect",
            failedReporter: id === "reporter" ? "a11y" : undefined,
          };
          requestAnimationFrame(() => {
            document.querySelector("section").innerHTML = '<button>private</button>';
          });
        }
        if (id === "requests") {
          const section = document.querySelector("section");
          section.remove();
          // Both mounts block a fetch before the controls exist. Only the
          // second control attempts to load the optional provider.
          fetch("https://assets.invalid/private-startup").catch(() => {
            section.innerHTML = "<button>First</button><button>Second</button>";
            const [, second] = section.querySelectorAll("button");
            second.onclick = () => {
              const script = document.createElement("script");
              script.src = "https://assets.invalid/private-provider.js";
              document.head.append(script);
              new WebSocket("wss://assets.invalid/private-room");
            };
            document.querySelector("main").append(section);
          });
        }
        if (id === "clock") {
          document.querySelector("section").innerHTML =
            '<button>First</button><button>' + Date.now() + '</button>';
          if (Date.now() !== 0) throw Error("unexpected clock");
        }
        if (id.startsWith("list--")) {
          const outer = document.querySelector("section").attachShadow({mode:"open"});
          const inner = outer.appendChild(document.createElement("aside")).attachShadow({mode:"open"});
          inner.innerHTML = '<button>private first</button><button>private second</button><button disabled>Ignored</button><button tabindex="-1">Ignored</button>';
          const [first, second] = inner.querySelectorAll("button");
          first.onclick = () => second.remove();
          second.onclick = () => second.remove();
        }
      </script>`,
    );
    const result = await scanFocus(root, {
      filter: "list--",
      sample: true,
      workers: 2,
      settleMs: 30,
    });
    assert.deepEqual([result.controls, result.checked, result.skipped], [4, 2, 2]);
    assert.equal(result.exitCode, 1);
    assert.equal(result.revision, undefined);
    assert.deepEqual(
      result.reports[0].findings.map((f) => f.outcome),
      ["pass", "fail"],
    );
    assert.deepEqual(
      result.reports[1].findings.map((f) => f.outcome),
      ["not_applicable"],
    );
    assert.equal(result.reports[0].findings[1].coverage.position, 2);
    assert.doesNotMatch(JSON.stringify(result), /private/);
    const variants = await scanFocus(root, {
      filter: "list--",
      sample: "variants",
      workers: 1,
      settleMs: 30,
    });
    assert.deepEqual([variants.controls, variants.checked, variants.skipped], [4, 3, 1]);
    assert.equal(variants.reports[1].environment.selection, "variants");
    assert.equal(variants.reports[1].environment.checked, 1);
    assert.doesNotMatch(JSON.stringify(variants), /private/);
    await assert.rejects(scanFocus(root, { sample: "random" }), /variants/);
    await assert.rejects(
      scanFocus(root, { sample: "variants", control: 2, story: ["list--b"] }),
      /sampling/,
    );
    const requests = await scanFocus(root, { story: ["requests"] });
    assert.equal(requests.exitCode, 0);
    assert.equal(requests.counts.pass, 2);
    const [run] = requests.reports;
    assert.equal(run.environment.blockedRequests, 4);
    assert.equal(run.environment.blockedResourceTypes, "fetch, script, websocket");
    const [quiet, provider] = run.findings;
    assert.equal(quiet.witness.blockedRequests, undefined);
    assert.equal(provider.witness.blockedRequests, 2);
    assert.equal(provider.witness.blockedResourceTypes, "script, websocket");
    assert.doesNotMatch(JSON.stringify(requests), /private|assets\.invalid/);

    const clock = await scanFocus(root, { story: ["clock"], fixedTime: new Date(0) });
    assert.equal(clock.counts.pass, 2);
    assert.equal(clock.reports[0].environment.fixedTime, "1970-01-01T00:00:00.000Z");
    await assert.rejects(scanFocus(root, { fixedTime: new Date(NaN) }), /valid fixed time/);
    const missing = await scanFocus(root, { story: ["empty"], control: 1 });
    assert.equal(missing.exitCode, 2);
    const broken = await scanFocus(root, { story: ["broken"] });
    assert.equal(broken.exitCode, 3);
    assert.doesNotMatch(JSON.stringify(broken), /private/);
    await assert.rejects(scanFocus(root, { played: true }), /addon/);
    await assert.rejects(scanFocus(root, { control: 1 }), /one story/);
    writeFileSync(join(root, "ui-verifier.json"), "{}");
    const addon = await scanFocus(root, { story: ["effect", "reporter", "unconfirmed"] });
    assert.equal(addon.exitCode, 3);
    assert.equal(addon.counts.pass, 1);
    assert.equal(addon.counts.error, 2);
    const finding = (id) => addon.reports.find((report) => report.storyId === id).findings[0];
    assert.match(finding("reporter").summary, /accessibility reporter/);
    assert.match(finding("unconfirmed").summary, /Unconfirmed story completion/);
    assert.doesNotMatch(JSON.stringify(addon), /private/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
