import { once } from "node:events";
import { createServer } from "node:http";
import { extname } from "node:path";
import { gzipSync } from "node:zlib";
import type { Page } from "playwright";

export interface DeliveryAsset {
  /** Absolute URL path on the local origin, without a query or fragment. */
  path: string;
  body: Uint8Array | string;
  contentType?: string;
}

export interface AssetRequest {
  path: string;
  /** Bytes of the compressed response body, excluding headers. */
  bytes: number;
}

const media: Record<string, string> = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".wasm": "application/wasm",
};

/** Serve only the given production files on loopback. Use immutable asset
 * names and navigate twice in the same context to exercise its HTTP cache.
 * Open a separate server per parallel trial so the request logs cannot mix. */
export async function serveAssets(assets: Iterable<DeliveryAsset>) {
  const files = new Map<string, { body: Buffer; type: string; gzip?: Buffer }>();
  for (const { path, body, contentType } of assets) {
    if (!path.startsWith("/") || new URL(path, "http://localhost").pathname !== path)
      throw new Error("Expected an absolute asset path without a query or fragment.");
    const type = contentType ?? media[extname(path)] ?? "application/octet-stream";
    const bytes = Buffer.from(body);
    const prior = files.get(path);
    if (prior && (type !== prior.type || !bytes.equals(prior.body)))
      throw new Error("Conflicting delivery assets at " + path);
    if (!prior) files.set(path, { body: bytes, type });
  }
  const requests: AssetRequest[] = [];
  const server = createServer((req, res) => {
    const path = (req.url ?? "").replace(/\?.*$/, "");
    const file = files.get(path);
    if (!file) {
      res.writeHead(404).end();
      return;
    }
    file.gzip ??= gzipSync(file.body, { level: 9 });
    requests.push({ path, bytes: file.gzip.length });
    res.writeHead(200, {
      "Content-Type": file.type,
      "Content-Encoding": "gzip",
      "Content-Length": file.gzip.length,
      "Cache-Control": file.type.startsWith("text/html")
        ? "no-store"
        : "public, max-age=86400, immutable",
      "Content-Security-Policy":
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'",
    });
    res.end(file.gzip);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No local HTTP port.");
  return {
    base: "http://127.0.0.1:" + address.port,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}

/** Pair browser observations with same-origin server bytes for one visit.
 * Capture the request offset before navigating. Wait for the app's actual
 * ready condition before calling, since only its owner knows that condition. */
export async function measureAssets(page: Page, requests: readonly AssetRequest[], start: number) {
  if (!Number.isInteger(start) || start < 0 || start > requests.length)
    throw new Error("Invalid request offset.");
  const documentMetrics = await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => done())),
    );
    const assets = performance
      .getEntriesByType("resource")
      .filter((entry): entry is PerformanceResourceTiming => {
        if (!(entry instanceof PerformanceResourceTiming)) return false;
        const url = new URL(entry.name);
        return url.origin === location.origin && /\.(css|m?js)$/.test(url.pathname);
      });
    const sheets = [...document.styleSheets].filter(
      (sheet) => sheet.href && new URL(sheet.href).origin === location.origin,
    );
    const layers = new Set<string>();
    for (const sheet of sheets) {
      for (const rule of sheet.cssRules) {
        if (rule instanceof CSSLayerStatementRule)
          for (const name of rule.nameList) layers.add(name);
        else if (rule instanceof CSSLayerBlockRule) layers.add(rule.name);
      }
    }
    return {
      sheets: sheets.length,
      layers: [...layers],
      overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
      transfer: assets.reduce((sum, entry) => sum + entry.transferSize, 0),
      cached: assets.filter((r) => r.transferSize === 0 && r.decodedBodySize > 0).length,
      cssNames: assets.map((r) => new URL(r.name).pathname).filter((path) => path.endsWith(".css")),
    };
  });
  let js = 0,
    css = 0;
  for (const { path, bytes } of requests.slice(start)) {
    if (/\.m?js$/.test(path)) js += bytes;
    if (path.endsWith(".css")) css += bytes;
  }
  return { ...documentMetrics, js, css };
}

/** Compare decoded RGBA samples. A dimension change needs a separate
 * decision and cannot be counted by comparing flattened pixel arrays. */
export async function changedPixels(page: Page, first: Buffer, second: Buffer) {
  if (first.equals(second)) return 0;
  return page.evaluate(
    async ({ before, after }) => {
      async function decode(image: string) {
        const bytes = Uint8Array.from(atob(image), (c) => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
        try {
          const { width, height } = bitmap;
          const ctx = new OffscreenCanvas(width, height).getContext("2d");
          if (!ctx) throw new Error("No canvas available for pixel comparison.");
          ctx.drawImage(bitmap, 0, 0);
          return {
            width,
            height,
            pixels: new Uint32Array(ctx.getImageData(0, 0, width, height).data.buffer),
          };
        } finally {
          bitmap.close();
        }
      }
      const [a, b] = await Promise.all([decode(before), decode(after)]);
      if (a.width !== b.width || a.height !== b.height)
        throw new Error("Screenshot dimensions differ.");
      let mismatch = 0;
      for (let i = 0; i < a.pixels.length; i++) if (a.pixels[i] !== b.pixels[i]) mismatch++;
      return mismatch;
    },
    { before: first.toString("base64"), after: second.toString("base64") },
  );
}
