import { setTimeout, clearTimeout } from "node:timers";
import type { ConsoleMessage, Page } from "playwright";
import { preview } from "vite";
import { resolve } from "node:path";
import { isReport, report, sameRun, type Report } from "../policy/report.ts";
import { resolvePolicy } from "../policy/resolve.ts";
import { atDate } from "../policy/exceptions.ts";
import { recommended } from "../policy/recommended.ts";

/** Start a loopback-only preview of an existing static build. An app with
 * sandboxed runners may explicitly allow null-origin requests for particular
 * top-level public asset directories. Nothing else is granted that access. */
export interface PreviewOptions {
  sandboxAssets?: readonly string[];
}
export async function serveStorybook(directory: string, options: PreviewOptions = {}) {
  const root = resolve(directory);
  const assets = options.sandboxAssets ?? [];
  if (assets.some((name) => !/^[a-zA-Z0-9][\w-]*$/.test(name)))
    throw new Error("Expected a top-level asset directory.");
  const server = await preview({
    root,
    configFile: false,
    publicDir: false,
    plugins: assets.length
      ? [
          {
            name: "ui-verifier-runner-assets",
            configurePreviewServer(previewServer) {
              previewServer.middlewares.use((request, response, next) => {
                const path = new URL(request.url ?? "/", "http://localhost").pathname;
                if (
                  assets.some((name) => path.startsWith("/" + name + "/")) &&
                  request.headers.origin === "null"
                ) {
                  response.setHeader("Access-Control-Allow-Origin", "null");
                }
                next();
              });
            },
          },
        ]
      : [],
    envDir: false,
    logLevel: "silent",
    build: { outDir: root },
    preview: { host: "127.0.0.1", port: 0 },
  });
  const address = server.httpServer.address();
  if (!address || typeof address === "string") {
    await server.close();
    throw new Error("Cannot serve Storybook on loopback.");
  }
  return { base: "http://127.0.0.1:" + address.port, close: () => server.close() };
}

/** WebKit also routes local blobs created in sandboxed editor frames. */
export function isPreviewRequest(url: string, origin: string | undefined) {
  return new URL(url).origin === origin || url.startsWith("blob:null/");
}

export function unavailable(storyId: string, runId: string, reason: string, error = false): Report {
  const policy = resolvePolicy(recommended);
  return report(
    { storyId, runId, inputRevision: "unavailable" },
    policy,
    "unavailable",
    [
      {
        ruleId: "story",
        subject: storyId,
        scope: "preview",
        method: "browser",
        outcome: error ? "error" : "unknown",
        summary: "The preview did not produce a report.",
        reason,
      },
    ],
    {},
  );
}

export async function verifyStory(
  page: Page,
  base: string,
  storyId: string,
  theme: string,
  timeout: number,
  initial = false,
): Promise<Report> {
  const url = new URL("/iframe.html", base);
  url.search = new URLSearchParams({
    viewMode: "story",
    // Storybook disables play functions when embedded. The default matches the manager.
    ...(initial && { embed: "true" }),
    id: storyId,
    globals: "theme:" + theme,
  }).toString();
  // Playwright emits this warning from its injected script only when a
  // registration is attempted. Keep no application logs, worker URLs or stacks.
  let blocked = 0;
  const observe = (message: ConsoleMessage) => {
    if (
      message.type() === "warning" &&
      !message.location().url &&
      message.text() === "Service Worker registration blocked by Playwright"
    )
      blocked++;
  };
  page.on("console", observe);
  try {
    const result = await verifyMountedStory(page, storyId, timeout, url);
    if (blocked) {
      result.environment.blockedServiceWorkerRegistrations = blocked;
      for (const item of result.findings) {
        if (item.ruleId !== "story" || item.outcome === "pass" || item.outcome === "not_applicable")
          continue;
        item.reason = [
          item.reason,
          "The runner blocked service worker registration. If this story relies on a worker, use a compatible browser runner or a local fixture.",
        ]
          .filter(Boolean)
          .join(" ");
      }
    }
    return result;
  } finally {
    page.off("console", observe);
  }
}

/** Optionally navigate first. Sample an existing story in place for keyboard probes. */
export async function verifyMountedStory(
  page: Page,
  storyId: string,
  timeout: number,
  url?: URL,
): Promise<Report> {
  const runId = crypto.randomUUID();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (url) await page.goto(url.href, { waitUntil: "domcontentloaded", timeout });
    await page.waitForFunction(
      (id) =>
        document.body?.classList.contains("sb-show-errordisplay") ||
        window.__uiVerifier?.storyId === id,
      storyId,
      { timeout },
    );
    const result = await Promise.race([
      page.evaluate(
        async ({ id, runId }) => {
          const bridge = window.__uiVerifier;
          if (!bridge || bridge.storyId !== id) return null;
          const { inputRevision } = bridge;
          const value: unknown = await bridge.verify(runId);
          if (window.__uiVerifier !== bridge || bridge.inputRevision !== inputRevision) return null;
          return { inputRevision, value };
        },
        { id: storyId, runId },
      ),
      new Promise<undefined>((done) => {
        timer = setTimeout(() => done(undefined), timeout);
      }),
    ]);
    if (result === undefined)
      return unavailable(storyId, runId, "The verification budget expired.");
    if (result === null) return unavailable(storyId, runId, "The story failed to render.", true);
    const { inputRevision, value } = result;
    if (!sameRun({ storyId, runId, inputRevision }, value) || !isReport(value))
      return unavailable(
        storyId,
        runId,
        "The preview returned an unrelated or invalid report.",
        true,
      );
    // A fixture can pin the preview clock. The runner must also apply
    // today's expiry before returning a fresh result to CI.
    const policy = atDate(value.policy, new Date().toISOString().slice(0, 10));
    if (policy === value.policy) return value;
    return report(
      { storyId, runId, inputRevision },
      policy,
      value.policyRevision,
      value.findings,
      value.environment,
    );
  } catch (error) {
    return error instanceof Error && error.name === "TimeoutError"
      ? unavailable(
          storyId,
          runId,
          "Timed out. Check the Storybook addon, fixture and required assets.",
        )
      : unavailable(
          storyId,
          runId,
          "Browser verification crashed. Replay this story locally.",
          true,
        );
  } finally {
    clearTimeout(timer);
  }
}
