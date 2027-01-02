// Serves one folder on a free loopback port, for browser tests.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };

// Ports above 1023 that Chromium and WebKit refuse to open (ERR_UNSAFE_PORT); port 0 can hand one out.
const BLOCKED = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);

export async function serve(root) {
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    try {
      const body = await readFile(join(root, path === "/" ? "index.html" : path));
      res.writeHead(200, { "content-type": TYPES[extname(path)] || (path === "/" ? TYPES[".html"] : "application/octet-stream") }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  const listen = () => new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  await listen();
  while (BLOCKED.has(server.address().port)) {
    await new Promise(resolve => server.close(resolve));
    await listen();
  }
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}
