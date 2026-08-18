// Minimal static file server (no dependencies) used for local development and
// for driving the built game from Playwright. Serves a directory as-is.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webm": "video/webm",
  ".ico": "image/x-icon",
};

export async function startServer(rootDir, port = 4173, host = "127.0.0.1") {
  const root = resolve(rootDir);
  const server = createServer(async (req, res) => {
    try {
      let urlPath = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
      if (urlPath.endsWith("/")) urlPath += "index.html";
      const file = normalize(join(root, urlPath));
      if (!file.startsWith(root)) {
        res.writeHead(403).end("forbidden");
        return;
      }
      const st = await stat(file).catch(() => null);
      const target = st && st.isDirectory() ? join(file, "index.html") : file;
      const body = await readFile(target);
      res.writeHead(200, { "content-type": MIME[extname(target)] ?? "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  await new Promise((resolveListen) => server.listen(port, host, resolveListen));
  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;
  return {
    server,
    url: `http://${host}:${actualPort}/`,
    close: () => new Promise((r) => server.close(r)),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2] ?? "dist";
  const port = Number(process.argv[3] ?? 4173);
  const { url } = await startServer(root, port, "0.0.0.0");
  console.log(`[serve] serving ${root} at ${url}`);
}
