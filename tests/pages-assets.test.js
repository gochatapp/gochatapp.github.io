"use strict";
/*
  Regression test for the GitHub Pages build.

  Every local src/href a published page points at must be a real file sitting
  next to that page. The "Browse Chat Assets" page (browser_static.html ->
  browser.html) used to load "/static/app.js" and "/static/styles.css". Pages
  serves this repo root and has no /static/ folder, so both requests answered
  404 and the browse page rendered an empty grid with no explanation.
  tools\sync.bat re-copies those files from pychat\web, which is a Flask app that
  really does serve /static/..., so this test also guards the fix from regressing
  after the next sync.

  Run: node tests/pages-assets.test.js
*/
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");

const PAGES = [
  "index.html",
  "browser.html",
  "browser_static.html",
  "charxi_online.html",
  "docs.html",
  "whats-new.html",
  "chat/charxi_online.html",
  "chat/persona_maker.html",
  "chat/story_creator.html",
];

// http:, https:, mailto:, data:, javascript:, //cdn.example.com, #anchor
const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;
// URLs assembled at runtime (docs.html builds "docs/<file>" from JS), not
// literal paths on disk.
const RUNTIME_BUILT = /[${}<>`'"+()\s]|%[0-9A-Fa-f]{2}/;

const failures = [];

function check(name, ok, detail) {
  if (ok) {
    console.log(`  ok   ${name}`);
    return;
  }
  failures.push(detail ? `${name} — ${detail}` : name);
  console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
}

function localRefs(html) {
  const out = [];
  for (const m of html.matchAll(/\b(?:src|href)\s*=\s*"([^"]*)"/gi)) out.push(m[1]);
  return [...new Set(out)];
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

// Pull one function's source out of app.js by brace matching, so the checks
// below exercise the shipped code instead of a copy of it.
function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  if (start < 0) return "";
  // Keep the "async" keyword: without it "await" is a syntax error.
  const prefix = /async\s+$/.test(source.slice(Math.max(0, start - 10), start)) ? "async " : "";
  let depth = 0;
  for (let i = source.indexOf("{", start); i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0) return prefix + source.slice(start, i + 1);
  }
  return "";
}

const jsonRes = data => ({ ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) });
const statusRes = status => ({ ok: false, status, json: async () => ({}), text: async () => "" });

// Runs the app's own normalizeStoreText/parseStoreResponse/loadStaticStore with
// a scripted fetch, and reports every URL that was requested.
async function runStoreLoader(appJs, handler) {
  const pieces = [
    extractFunction(appJs, "normalizeStoreText"),
    extractFunction(appJs, "parseStoreResponse"),
    extractFunction(appJs, "loadStaticStore"),
  ];
  const calls = [];
  const fetchImpl = async (url) => { calls.push(String(url)); return handler(String(url), calls.length); };
  const ctx = vm.createContext({
    fetch: fetchImpl,
    currentStoreOwner: (appJs.match(/const currentStoreOwner = "([^"]+)"/) || [])[1],
    storeGistId: (appJs.match(/const storeGistId = "([0-9a-f]+)"/) || [])[1],
    storeDbFileName: (appJs.match(/const storeDbFileName = "([^"]+)"/) || [])[1],
  });
  vm.runInContext(pieces.join("\n"), ctx);
  const result = await vm.runInContext("loadStaticStore()", ctx);
  return { result, calls };
}

async function checkStaticLoader(appJs) {
  const store = { roles: [{ id: "r1", rolename: "Test_One" }], stories: [], personas: [] };

  // 1. happy path: the CDN answers, so the rate-limited REST API is never hit
  const okRun = await runStoreLoader(appJs, () => jsonRes(store));
  check("loads straight from the CDN raw gist", okRun.calls.length === 1 && /gist\.githubusercontent\.com\/.+\/raw\/db_chatgo\.json$/.test(okRun.calls[0]),
    okRun.calls.join(" -> "));
  check("returns the parsed store", okRun.result && okRun.result.roles[0].rolename === "Test_One");

  // 2. CDN fails: fall back to the REST API and its revision-pinned raw_url
  const fallbackRun = await runStoreLoader(appJs, (url) => {
    if (url.includes("gist.githubusercontent.com") && !url.includes("/raw/rev/")) return statusRes(500);
    if (url.includes("api.github.com")) return jsonRes({ files: { "db_chatgo.json": { raw_url: "https://gist.githubusercontent.com/o/g/raw/rev/db_chatgo.json" } } });
    return jsonRes(store);
  });
  check("falls back to the REST API when the CDN fails", fallbackRun.calls.some(u => u.includes("api.github.com")),
    fallbackRun.calls.join(" -> "));
  check("fallback still returns the store", fallbackRun.result && fallbackRun.result.roles.length === 1);

  // 3. both fail: the message names both failures instead of a bare 403
  let failure = null;
  try {
    await runStoreLoader(appJs, (url) => statusRes(url.includes("api.github.com") ? 403 : 500));
  } catch (e) {
    failure = e.message;
  }
  check("reports both failures when the CDN and the API are down",
    !!failure && failure.includes("HTTP 403") && failure.includes("raw file: HTTP 500"),
    failure || "no error thrown");
}

// ---------------------------------------------------------------------------
// tools\fix_pages_paths.ps1 runs after every tools\sync.bat copy. It rewrote
// "/static/..." style paths once by replacing a single character per file
// (PowerShell unrolled the 2-item pair arrays, so "s" became "r"), so this test
// feeds it a pychat-shaped copy and checks the output byte by byte.
// ---------------------------------------------------------------------------
const SCRIPT = path.join(ROOT, "tools", "fix_pages_paths.ps1");

// What pychat\web hands us: absolute asset paths, a Flask-root link, and a
// section of ordinary prose that must survive untouched.
const SYNCED = {
  "browser.html": [
    '<link rel="stylesheet" href="/static/styles.css?v=11" />',
    '<a href="/">Home</a>',
    '<script src="/static/app.js?v=22"></script>',
    "<p>Sheets, stylesheets and short subheads should stay as they are.</p>",
  ].join("\n"),
  "browser_static.html": '<iframe src="/browser.html?static=1"></iframe>\n<p>sheets/should-shine</p>',
  "chat/story_creator.html": '<a href="/">&larr; Dashboard</a>\n<script src="/static/story_creator.js?v=2"></script>',
  "chat/persona_maker.html": '<a href="index.html">Home</a>\n<a href="/setup">Setup</a>\n<p>sheets/should-shine</p>',
};

const EXPECTED = {
  "browser.html": [
    '<link rel="stylesheet" href="styles.css?v=11" />',
    '<a href="index.html">Home</a>',
    '<script src="app.js?v=22"></script>',
    "<p>Sheets, stylesheets and short subheads should stay as they are.</p>",
  ].join("\n"),
  "browser_static.html": '<iframe src="browser.html?static=1"></iframe>\n<p>sheets/should-shine</p>',
  "chat/story_creator.html": '<a href="../index.html">&larr; Dashboard</a>\n<script src="story_creator.js?v=2"></script>',
  "chat/persona_maker.html": '<a href="../index.html">Home</a>\n<a href="charxi_online.html">Setup</a>\n<p>sheets/should-shine</p>',
};

function runFixScript(root) {
  return spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", SCRIPT, "-Root", root], {
    encoding: "utf8",
  });
}

function checkSyncRewrite() {
  check("tools/fix_pages_paths.ps1 exists", fs.existsSync(SCRIPT));
  if (!fs.existsSync(SCRIPT)) return;
  if (process.platform !== "win32") {
    console.log("  skip not Windows: batch sync only runs on Windows");
    return;
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pages-paths-"));
  try {
    for (const [rel, text] of Object.entries(SYNCED)) {
      const file = path.join(tmp, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text, "utf8");
    }

    const run = runFixScript(tmp);
    check("script exits 0", run.status === 0, (run.stderr || "").trim().split("\n").pop());

    for (const [rel, expected] of Object.entries(EXPECTED)) {
      const actual = fs.readFileSync(path.join(tmp, rel), "utf8").replace(/\r\n/g, "\n");
      if (actual === expected) {
        check(`${rel}: rewritten exactly as expected`, true);
      } else {
        const diff = actual.split("\n").filter((line, i) => line !== expected.split("\n")[i]);
        check(`${rel}: rewritten exactly as expected`, false, diff.join(" | ").slice(0, 200));
      }
    }

    // Running it twice must be a no-op: sync.bat can be re-run at any time.
    const again = runFixScript(tmp);
    check("second run changes nothing", /0 file\(s\) updated/.test(again.stdout || ""),
      (again.stdout || "").trim().split("\n").pop());
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  // And the checked-in pages must already be the script's fixed point, which
  // fails loudly if someone syncs a page with a new absolute path.
  const repoRun = runFixScript(ROOT);
  check("the published pages are already Pages-safe", /0 file\(s\) updated/.test(repoRun.stdout || ""),
    (repoRun.stdout || "").trim());
}

async function main() {
  console.log("1. every local reference in the published pages resolves");
  for (const page of PAGES) {
    const file = path.join(ROOT, page);
    check(`${page} exists`, fs.existsSync(file));
    if (!fs.existsSync(file)) continue;

    for (const raw of localRefs(fs.readFileSync(file, "utf8"))) {
      if (!raw || EXTERNAL.test(raw) || RUNTIME_BUILT.test(raw)) continue;
      const rel = raw.split(/[?#]/)[0];
      if (!rel) continue;
      check(`${page}: "${raw}" is not a server-absolute path`, !rel.startsWith("/"),
        "GitHub Pages serves the repo root, so /static/... and /setup 404");
      const target = path.resolve(path.dirname(file), rel);
      check(`${page}: "${raw}" resolves to a file`, fs.existsSync(target),
        `missing ${path.relative(ROOT, target).replace(/\\/g, "/")}`);
    }
  }

  console.log("\n2. the asset browser is wired to the repo-root copies");
  const browserHtml = read("browser.html");
  check("browser.html is the page index.html links",
    /href="browser_static\.html"/.test(read("index.html")));
  check("browser.html loads styles.css", /<link\b[^>]*href="styles\.css\?v=\d+"/.test(browserHtml));
  check("browser.html loads app.js", /<script\b[^>]*src="app\.js\?v=\d+"/.test(browserHtml));
  const browserAssetRefs = localRefs(browserHtml).filter(r => r && !EXTERNAL.test(r));
  check("browser.html references no /static/ path",
    !browserAssetRefs.some(r => r.startsWith("/static/")),
    browserAssetRefs.filter(r => r.startsWith("/static/")).join(", "));
  check("browser.html Home goes back to the site index", /href="index\.html"/.test(browserHtml));

  console.log("\n3. browser_static.html frames the static browser relatively");
  const staticHtml = read("browser_static.html");
  check("iframe points at browser.html?static=1",
    /<iframe\b[^>]*src="browser\.html\?static=1"/.test(staticHtml));
  check("iframe src is relative", !/<iframe\b[^>]*src="\//.test(staticHtml));

  console.log("\n4. the static store loader survives GitHub API rate limits");
  const appJs = read("app.js");
  // Look inside loadStaticStore only: the explanatory comment above it names
  // api.github.com before the code reaches that line. Only whole-line comments
  // are stripped — an inline strip would eat the "//" in "https://".
  const loader = (appJs.match(/async function loadStaticStore\(\)\s*\{[\s\S]*?\n\}/) || [])[0] || "";
  const loaderCode = loader.replace(/^\s*\/\/[^\n]*/gm, "");
  const cdnAt = loaderCode.indexOf("gist.githubusercontent.com");
  const apiAt = loaderCode.indexOf("api.github.com");
  check("app.js defines loadStaticStore()", loader.length > 0);
  check("loads the store from the CDN raw gist", cdnAt > -1);
  check("keeps the REST API as a fallback", apiAt > cdnAt);

  console.log("\n5. the live store document is reachable (best effort)");
  const gistId = (appJs.match(/const storeGistId = "([0-9a-f]+)"/) || [])[1];
  const storeOwner = (appJs.match(/const currentStoreOwner = "([^"]+)"/) || [])[1];
  const storeFile = (appJs.match(/const storeDbFileName = "([^"]+)"/) || [])[1];
  check("app.js declares the store gist, owner and file", !!(gistId && storeOwner && storeFile));
  if (gistId && storeOwner && storeFile) {
    const url = `https://gist.githubusercontent.com/${storeOwner}/${gistId}/raw/${storeFile}`;
    try {
      const res = await fetch(url, { cache: "no-store" });
      check("store gist responds 200", res.ok, `HTTP ${res.status}`);
      if (res.ok) {
        const data = await res.json();
        check("store gist parses and lists roles",
          Array.isArray(data.roles) && data.roles.length > 0, `${(data.roles || []).length} roles`);
      }
    } catch (e) {
      console.log(`  skip offline: ${e.message}`);
    }
  }

  console.log("\n6. loadStaticStore() behaves correctly (real app.js source, stubbed network)");
  try {
    await checkStaticLoader(appJs);
  } catch (e) {
    check("loadStaticStore() runs against a stubbed network", false, e.message);
  }

  console.log("\n7. tools\\fix_pages_paths.ps1 rewrites a fresh sync safely");
  try {
    await checkSyncRewrite();
  } catch (e) {
    check("fix_pages_paths.ps1 runs", false, e.message);
  }

  if (failures.length) {
    console.error(`\n${failures.length} check(s) failed:`);
    for (const f of failures) console.error("  - " + f);
    process.exitCode = 1;
    return;
  }
  console.log("\nAll page asset checks passed.");
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
