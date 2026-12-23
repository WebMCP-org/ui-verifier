import type { Finding } from "./report.ts";

type RequestId = "A" | "B";
export const searchContract = { id: "search/latest-accepted", version: "2.0.0" };

export interface SearchDriver {
  /** True for B only if both requests are now outstanding. */
  begin(id: RequestId): Promise<boolean>;
  deliver(id: RequestId): Promise<boolean>;
  visible(): Promise<RequestId | undefined>;
  /** Press ArrowDown and Enter and read a callback result independent of the list. */
  commit(): Promise<RequestId | "none" | "multiple" | "premature" | undefined>;
  dispose(): Promise<void>;
}

export async function replaySearch(
  driver: SearchDriver,
  subject: string,
  method: "browser" | "bounded" = "bounded",
): Promise<Finding> {
  const schedule = ["start A", "start B", "resolve B", "resolve A"];
  const base = {
    subject,
    ruleId: "AS01",
    method,
    scope: "One overlapping search with two successful replies and keyboard selection",
    steps: schedule,
    contract: searchContract,
    assumptions: [
      "Distinct results identify each request. The fixture exposes each commit independently of its list.",
      "One ArrowDown and Enter should select the only result. Pending, failed and cancelled requests require separate checks.",
    ],
  } as const;
  const unknown = (reason: string): Finding => ({
    ...base,
    outcome: "unknown",
    summary: "Search ordering or selection was not observable.",
    reason,
  });
  async function run(): Promise<Finding> {
    if (!(await driver.begin("A")) || !(await driver.begin("B")))
      return unknown("Observe two distinct pending requests before delivering either reply.");
    if (!(await driver.deliver("B")) || (await driver.visible()) !== "B")
      return unknown("The newer results must be visible before resolving the older request.");
    if (!(await driver.deliver("A"))) return unknown("The earlier reply was not delivered.");
    const observed = await driver.visible();
    if (!observed) return unknown("No unique result identity was visible after both replies.");
    const visible = ["B", observed];
    const coverage = { schedules: 1, accepted: 2, delivered: 2 };
    if (observed !== "B")
      return {
        ...base,
        outcome: "fail",
        summary: "An earlier search replaced the newer results.",
        expected: "B",
        observed,
        coverage,
        witness: { schedule, visible },
      };
    schedule.push("ArrowDown", "Enter");
    const committed = await driver.commit();
    if (!committed)
      return unknown("Read a distinct callback identity separately from the highlighted option.");
    return {
      ...base,
      outcome: committed === "B" ? "pass" : "fail",
      summary:
        committed === "B"
          ? "The newer result stayed visible and Enter committed it once."
          : "The list stayed current but the selection did not commit the newer result exactly once.",
      expected: "B",
      observed: committed,
      coverage,
      witness: { schedule, visible, committed },
    };
  }
  try {
    try {
      return await run();
    } finally {
      await driver.dispose();
    }
  } catch {
    return {
      ...base,
      outcome: "error",
      summary: "The search adapter threw during replay.",
      reason: "Check the local fixture or its teardown.",
    };
  }
}
