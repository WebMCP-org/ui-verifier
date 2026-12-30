import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { serveStorybook } from "@mcp-b/ui-verifier/runner/preview-server";
import { collect } from "@mcp-b/ui-verifier/storybook/inputs";

// Exercise the packed drivers in one fresh registry. The synthetic failures
// belong to the test, so they never enter the customer's example or inventory.
export async function checkComponents(browser) {
  const dist = fileURLToPath(new URL("../", import.meta.resolve("@mcp-b/ui-verifier/web")));
  const server = await serveStorybook(dist);
  const page = await browser.newPage();
  try {
    const url = server.base + "/fixture.html";
    await page.route(url, (route) =>
      route.fulfill({ contentType: "text/html", body: "<!doctype html><main></main>" }),
    );
    await page.goto(url);
    await checkAttributes(page);
    await checkEvents(page);
    await checkSelection(page);
  } finally {
    await page.close();
    await server.close();
  }
}

async function checkAttributes(page) {
  const inputs = (requiredObservedAttributes, path = "custom-elements.json") =>
    collect({ manifests: [path], requiredObservedAttributes }, process.cwd(), () => {});
  const required = inputs({ "order-quantity": ["stale"] });
  assert.notEqual(required.revision, inputs().revision);
  const absent = inputs({ "order-quantity": ["stale"] }, "absent.json");
  assert.equal(absent.evidence[0].ruleId, "manifest");
  assert.equal(absent.evidence[0].outcome, "unknown");
  for (const invalid of [
    { typo: [] },
    { "order-quantity": ["typo"] },
    { "order-quantity": ["stale", "stale"] },
  ])
    assert.throws(() => inputs(invalid), /requiredObservedAttributes/);
  const outcomes = await page.evaluate(async (contracts) => {
    const { checkElements } = await import(new URL("browser/elements.js", location.href).href);
    customElements.define(
      "order-quantity",
      class extends HTMLElement {
        static observedAttributes = ["stale"];
      },
    );
    customElements.define("x-badge", class extends HTMLElement {});
    customElements.define(
      "x-mixed",
      class extends HTMLElement {
        static observedAttributes = ["busy"];
        attributeChangedCallback() {
          this.textContent = "Changed";
        }
      },
    );
    document.querySelector("main").innerHTML = `
      <style>x-badge[variant=danger] { color: red }</style>
      <x-badge variant="danger"></x-badge><x-mixed busy></x-mixed><order-quantity></order-quantity>`;
    async function observe(items) {
      const findings = await checkElements(
        items,
        new AbortController().signal,
        (id) => id === "CE01",
      );
      return findings.map((finding) => finding.outcome);
    }
    const badge = { tag: "x-badge", attributes: ["variant"] };
    const mixed = { tag: "x-mixed", attributes: ["busy", "variant"] };
    return {
      css: getComputedStyle(document.querySelector("x-badge")).color,
      inferred: await observe([badge, mixed]),
      explicit: await observe([
        { ...badge, requiredObservedAttributes: [] },
        { ...mixed, requiredObservedAttributes: ["busy"] },
        ...contracts,
      ]),
    };
  }, required.contracts);
  assert.deepEqual(outcomes, {
    css: "rgb(255, 0, 0)",
    inferred: ["unknown", "unknown"],
    explicit: ["not_applicable", "pass", "fail"],
  });
}

async function checkEvents(page) {
  const results = await page.evaluate(async () => {
    const { checkShadow } = await import(new URL("browser/shadow.js", location.href).href);
    const canvas = document.querySelector("main");
    canvas.innerHTML = "<x-picker></x-picker><aside></aside>";
    const host = canvas.firstElementChild;
    const button = document.createElement("button");
    button.textContent = "Select";
    host.attachShadow({ mode: "open" }).append(button);
    const name = "x-select";
    const send = (node, composed = false, bubbles = true) =>
      node.dispatchEvent(new CustomEvent(name, { bubbles, composed }));
    async function fire(handler) {
      button.onclick = handler;
      const [finding] = await checkShadow(
        canvas,
        [{ tag: "x-picker", events: [name] }],
        { host: "x-picker", event: { trigger: "button", name } },
        () => true,
        new AbortController().signal,
      );
      return [finding.outcome, finding.witness?.origin ?? null];
    }
    const direct = await fire(() => send(host));
    host.addEventListener(name, (event) => event.stopPropagation(), { once: true });
    return {
      direct,
      stopped: await fire(() => send(host)),
      silent: await fire(() => send(host, false, false)),
      private: await fire(() => send(button)),
      composed: await fire(() => send(button, true)),
      translated: await fire(() => {
        send(button);
        send(host);
      }),
      duplicate: await fire(() => {
        send(button, true);
        send(host);
      }),
      unrelated: await fire(() => send(canvas.lastElementChild)),
      removed: await fire(() => {
        send(host);
        host.remove();
      }),
    };
  });
  assert.deepEqual(results, {
    direct: ["pass", "host"],
    stopped: ["fail", "host"],
    silent: ["fail", "host"],
    private: ["fail", "shadow"],
    composed: ["pass", "shadow"],
    translated: ["pass", "host"],
    duplicate: ["unknown", null],
    unrelated: ["unknown", null],
    removed: ["pass", "host"],
  });
}

async function checkSelection(page) {
  const outcomes = await page.evaluate(async () => {
    const { checkAction } = await import(new URL("behavior/action-dom.js", location.href).href);
    const canvas = document.querySelector("main");
    canvas.innerHTML =
      '<button id="a">Decoy</button><x-list></x-list><button id="send">Send</button><div id="log"></div>';
    const list = canvas.querySelector("x-list");
    const root = list.attachShadow({ mode: "open" });
    root.innerHTML = '<button id="a">A</button><button id="b">B</button><output></output>';
    const selected = root.querySelector("output");
    let decoy = 0;
    canvas.querySelector("#a").onclick = () => decoy++;
    for (const option of root.querySelectorAll("button"))
      option.onclick = () => {
        selected.textContent = option.textContent;
      };
    const inside = (selector) => ({ host: "x-list", selector });
    const action = {
      first: inside("#a"),
      next: inside("#b"),
      selected: inside("output"),
      invoke: "#send",
      committed: "#log",
      records: ["A", "B"],
    };
    const log = canvas.querySelector("#log");
    const send = canvas.querySelector("#send");
    async function replay(stale = false) {
      log.replaceChildren();
      send.onclick = () => {
        log.appendChild(document.createElement("div")).textContent = stale
          ? "A"
          : selected.textContent;
      };
      return (await checkAction(canvas, action, new AbortController().signal)).outcome;
    }
    const correct = await replay();
    const stale = await replay(true);
    root.append(send, log);
    action.invoke = inside("#send");
    action.committed = inside("#log");
    const nested = await replay();
    root
      .querySelector("#b")
      .addEventListener("click", () => send.replaceWith(send.cloneNode(true)));
    const remount = await replay();
    const duplicate = list.cloneNode();
    canvas.append(duplicate);
    const ambiguous = await replay();
    list.remove();
    duplicate.attachShadow({ mode: "closed" });
    const closed = await replay();
    return { correct, stale, nested, remount, ambiguous, closed, decoy };
  });
  assert.deepEqual(outcomes, {
    correct: "pass",
    stale: "fail",
    nested: "pass",
    remount: "unknown",
    ambiguous: "unknown",
    closed: "unknown",
    decoy: 0,
  });
}
