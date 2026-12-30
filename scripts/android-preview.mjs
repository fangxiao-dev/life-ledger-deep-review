// Developer-only preview of the Android screens and kit: bundles tests/preview/ on each request, in memory.
// Not product code; nothing here reaches public/ or any package.
// Usage: node scripts/android-preview.mjs [--lang=zh|en|de] [--port=4174]   (or ?lang=de in the address)
// ?styles=app first loads every stylesheet of public/index.html, to see the kit under the real global rules.
// ?theme=dark switches the token theme.
import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const LANGS = ["zh", "en", "de"];

const bundle = () => build({
  absWorkingDir: root, entryPoints: ["tests/preview/entry.jsx"], outdir: "preview-out", bundle: true, write: false,
  format: "esm", target: "es2022", jsx: "automatic", define: { "process.env.NODE_ENV": '"development"' },
});

const appStyles = async () => [...(await readFile(resolve(root, "public/index.html"), "utf8"))
  .matchAll(/<link rel="stylesheet" href="\.\/([^"?]+)/g)].map(match => match[1]);

const html = (lang, theme, styles) => `<!DOCTYPE html>
<html data-android-app data-default-lang="${lang}" data-theme="${theme}"${styles.length ? ' data-styles="app"' : ""}>
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Android preview</title><link rel="icon" href="data:,">${styles.map(name => `<link rel="stylesheet" href="/app/${name}">`).join("")}<link rel="stylesheet" href="/entry.css"><link rel="stylesheet" href="/android/fonts.css"></head>
<body data-active-view="today"><div id="root"></div><script type="module" src="/entry.js"></script></body>
</html>`;

// cache: bundle once instead of on every request (the tests); by hand, a reload picks up edits.
export function startPreview({ port = 4174, lang = "zh", cache = false } = {}) {
  if (!LANGS.includes(lang)) throw new Error(`Unknown language "${lang}": use ${LANGS.join(", ")}`);
  let built;
  const outputs = () => (cache ? built ||= bundle() : bundle());
  const server = createServer(async (request, response) => {
    const send = (status, type, body) => {
      // The policy makes the browser itself refuse any request that leaves this server.
      response.writeHead(status, {
        "content-type": `${type}; charset=utf-8`, "cache-control": "no-store",
        "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:",
      });
      response.end(body);
    };
    try {
      const { pathname: path, searchParams } = new URL(request.url, "http://127.0.0.1");
      if (path === "/") {
        const theme = searchParams.get("theme") === "dark" ? "dark" : "light";
        return send(200, "text/html", html(lang, theme, searchParams.get("styles") === "app" ? await appStyles() : []));
      }
      if (path.startsWith("/app/") && (await appStyles()).includes(path.slice(5))) {
        // The Google Fonts import is dropped: the preview makes no external request, and neither does Android.
        const css = await readFile(resolve(root, "public", path.slice(5)), "utf8");
        return send(200, "text/css", css.replace(/@import url\("https:[^)]*\);/g, ""));
      }
      // The Android product's bundled font, the only files served from that folder.
      if (path === "/android/fonts.css") return send(200, "text/css", await readFile(resolve(root, "ui/android/static/fonts.css"), "utf8"));
      if (path === "/android/plus-jakarta-sans-latin-wght-normal.woff2") {
        return send(200, "font/woff2", await readFile(resolve(root, "ui/android/static", path.slice(9))));
      }
      if (path !== "/entry.js" && path !== "/entry.css") return send(404, "text/plain", "Not found");
      const file = (await outputs()).outputFiles.find(output => output.path.endsWith(path.slice(1)));
      send(200, path.endsWith(".js") ? "text/javascript" : "text/css", file.text);
    } catch (error) {
      send(500, "text/plain", String(error.message || error));
    }
  });
  return new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(port, "127.0.0.1", () => done({ server, url: `http://127.0.0.1:${server.address().port}/` }));
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const option = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.split("=")[1];
  const { url } = await startPreview({ port: Number(option("port") ?? 4174), lang: option("lang") });
  console.log(`Android preview (preview only): ${url}  — add ?lang=en or ?lang=de to switch language`);
}
