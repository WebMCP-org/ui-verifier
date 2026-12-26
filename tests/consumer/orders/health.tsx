import * as React from "react";
import type { DashboardOptions } from "@mcp-b/ui-verifier/dashboard/components";

/** Keep the orders demo independent of any chart package. */
export const options: DashboardOptions = {
  books: { shop: "Orders" },
  sourceHref: (path, line) =>
    "https://github.com/WebMCP-org/ui-verifier/blob/main/tests/consumer/orders/" +
    encodeURIComponent(path) +
    (line ? "#L" + line : ""),
  counterexample: (issue) => issue.id === "order--original" && issue.rule === "FC01",
  Highlights({ data }) {
    const stories = data.inventory.stories;
    const count = stories.filter((s) => s.assertion).length;
    const label = count + " of " + stories.length + " order stories have direct checks";
    return (
      <section>
        <h2>Direct checks</h2>
        <svg role="img" aria-label={label} width="160" height="12" viewBox="0 0 160 12">
          <rect width="160" height="12" fill="currentColor" opacity="0.15" />
          <rect
            width={(160 * count) / Math.max(1, stories.length)}
            height="12"
            fill="currentColor"
          />
        </svg>
        <p className="health-note">{label}</p>
      </section>
    );
  },
  Comparison({ label, rows }) {
    return (
      <ul aria-label={label}>
        {rows.map((row) => (
          <li key={row.label}>
            {row.label} <meter aria-label={row.label} max={row.total || 1} value={row.count} />{" "}
            {row.text}
          </li>
        ))}
      </ul>
    );
  },
};
