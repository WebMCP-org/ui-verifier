import type { Plugin } from "vite";
import type { HealthReport } from "./report.ts";

/** Supply the same snapshot to Storybook dev and static output. Dev work
 * is lazy and concurrent requests share only the currently running job. */
export function healthPlugin(load: () => HealthReport | Promise<HealthReport>): Plugin {
  let pending: Promise<string> | undefined;
  function snapshot() {
    return (pending ??= Promise.resolve()
      .then(load)
      .then((report) => JSON.stringify(report) + "\n")
      .finally(() => {
        pending = undefined;
      }));
  }
  return {
    name: "storybook-health",
    configureServer(server) {
      server.middlewares.use("/health.json", (request, response, next) => {
        if (request.method !== "GET" && request.method !== "HEAD") return next();
        response.setHeader("Content-Type", "application/json");
        response.setHeader("Cache-Control", "no-store");
        snapshot().then(
          (json) => response.end(request.method === "HEAD" ? undefined : json),
          (error) => {
            server.config.logger.error(String(error));
            response.statusCode = 500;
            response.end(JSON.stringify({ error: "Health data could not be generated." }));
          },
        );
      });
    },
    async generateBundle() {
      this.emitFile({ type: "asset", fileName: "health.json", source: await snapshot() });
    },
  };
}
