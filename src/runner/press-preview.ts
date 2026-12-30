import type { Browser, Page } from "playwright";
import type { Finding } from "../policy/report.ts";
import { pressFinding } from "../behavior/press.ts";
import { BlockedRequests, restrictHTTP } from "./requests.ts";
import { blockedWorker, isBootstrapError, workerHint } from "./worker-block.ts";
import { confirmStory, StoryCompletionError, waitForPaint } from "./ready.ts";

interface Preview {
  browser: Browser;
  base: string;
  theme: "dark" | "light";
  viewport: { width: number; height: number };
  fixedTime?: number;
  timeout: number;
  addon: boolean;
  played: boolean;
  bootstrap: ReadonlySet<string>;
  blocked: BlockedRequests;
}

/** Each activation starts from an independent mount, including storage,
 * pending operations, focus and portals left by a previous activation. */
export async function visitControl(
  preview: Preview,
  storyId: string,
  run: (page: Page, beginCheck: () => void) => Promise<Finding | undefined>,
) {
  const { browser, base, theme, viewport, timeout, addon, played } = preview;
  const context = await browser.newContext({
    viewport,
    colorScheme: theme,
    reducedMotion: "reduce",
    serviceWorkers: "block",
    acceptDownloads: false,
  });
  const observation = {
    duringCheck: new BlockedRequests(),
    blockedWorkers: 0,
    stage: "unconfirmed",
  };
  let errors = 0;
  let phase: "loading" | "discovery" | "control" = "loading";
  let navigated = false;
  const error = (summary: string) => ({
    ...pressFinding("error", summary),
    ...(observation.blockedWorkers && { reason: workerHint }),
  });
  try {
    const blocked = (type: string) => {
      preview.blocked.add(type);
      // A request made while the story loads is not evidence about a control.
      if (phase === "control") observation.duringCheck.add(type);
    };
    await restrictHTTP(context, base, blocked);
    await context.routeWebSocket("**/*", (socket) => {
      blocked("websocket");
      return socket.close();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(timeout);
    if (preview.fixedTime !== undefined) await page.clock.setFixedTime(preview.fixedTime);
    page.on("pageerror", (error) => {
      if (!isBootstrapError(error, preview.bootstrap)) errors++;
    });
    page.on("console", (message) => {
      if (blockedWorker(message)) observation.blockedWorkers++;
    });
    page.on("popup", () => {
      navigated = true;
    });
    page.on("framenavigated", (frame) => {
      if (phase === "loading" || frame !== page.mainFrame()) return;
      const next = new URL(frame.url());
      if (
        next.origin !== base ||
        next.pathname !== "/iframe.html" ||
        next.searchParams.get("id") !== storyId
      )
        navigated = true;
    });
    const url = new URL("/iframe.html", base);
    url.search = new URLSearchParams({
      id: storyId,
      viewMode: "story",
      globals: "theme:" + theme,
      ...(played ? {} : { embed: "true" }),
    }).toString();
    const response = await page.goto(url.href, { waitUntil: "domcontentloaded" });
    if (!response?.ok())
      return { ...observation, finding: error("The story frame could not load.") };
    await page.waitForFunction(
      ({ id, addon }) => {
        if (document.body?.classList.contains("sb-show-errordisplay")) return true;
        if (document.fonts.status !== "loaded") return false;
        return addon
          ? window.__uiVerifier?.storyId === id
          : !!document.querySelector("#storybook-root > *");
      },
      { id: storyId, addon },
      { timeout },
    );
    // Even a completed render can precede a component's first effect.
    await waitForPaint(page, timeout);
    if (addon) {
      try {
        observation.stage = await confirmStory(page, storyId, !played);
      } catch (cause) {
        if (!(cause instanceof StoryCompletionError)) throw cause;
        return { ...observation, finding: error(cause.message) };
      }
    } else observation.stage = "initial";
    const broken = () =>
      page.evaluate(() => document.body?.classList.contains("sb-show-errordisplay"));
    if ((await broken()) || errors)
      return { ...observation, finding: error("The story failed before keyboard input.") };
    phase = "discovery";
    const finding = await run(page, () => {
      phase = "control";
    });
    if (navigated)
      return {
        ...observation,
        finding: pressFinding(
          "unknown",
          "The action opened another page. Verify its focus separately.",
        ),
      };
    if ((await broken()) || errors)
      return {
        ...observation,
        finding: error("The story raised an error during keyboard activation."),
      };
    return { ...observation, finding };
  } catch {
    const finding = navigated
      ? pressFinding("unknown", "The action left this page. Verify the destination separately.")
      : error(
          phase !== "loading"
            ? "The keyboard replay could not finish. Check the fixture and timeout."
            : "The story did not finish rendering. Check the preview and its assets.",
        );
    return { ...observation, finding };
  } finally {
    await context.close();
  }
}
