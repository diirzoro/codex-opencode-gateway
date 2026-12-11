"""Fixed Playwright program run inside a pre-provisioned Node preview image."""

PROGRAM = r"""
const fs = require("node:fs");
const http = require("node:http");
const { once } = require("node:events");
const { Transform, pipeline } = require("node:stream");
const origin = "http://127.0.0.1:8080";
const base = "/opt/gateway-preview-browser";
if (!fs.existsSync(base + "/node_modules/playwright") || !fs.existsSync(base + "/chromium")) {
  console.log(JSON.stringify({error:"preview_browser_not_installed"}));
  process.exit(0);
}
const { chromium } = require(base + "/node_modules/playwright");
const steps = JSON.parse(fs.readFileSync(0, "utf8"));
const hopHeaders = new Set([
  "connection", "keep-alive", "proxy-connection", "proxy-authenticate",
  "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade"
]);

function forwardedHeaders(headers) {
  const connectionTokens = String(headers.connection || "").toLowerCase().split(",").map(x => x.trim());
  return Object.fromEntries(Object.entries(headers)
    .filter(([name]) => !hopHeaders.has(name) && !connectionTokens.includes(name)));
}

function byteLimit(limit) {
  let size = 0;
  return new Transform({
    transform(chunk, _, done) {
      size += chunk.length;
      if (size > limit) return done(new Error("preview_http_limit"));
      done(null, chunk);
    }
  });
}

let forwarded = 0;
const proxy = http.createServer({maxHeaderSize:16384, requestTimeout:6000, headersTimeout:5000}, (req, res) => {
  let target;
  try { target = new URL(req.url); } catch {}
  if (!target || target.origin !== origin || target.username || target.password ||
      req.headers["sec-fetch-dest"] === "iframe" || req.headers["sec-fetch-dest"] === "frame") {
    res.writeHead(403, {"connection":"close"}).end();
    return;
  }
  forwarded++;
  const upstream = http.request({
    hostname:"127.0.0.1", port:8080, path:target.pathname + target.search,
    method:req.method, headers:{...forwardedHeaders(req.headers), host:"127.0.0.1:8080"}, agent:false
  }, response => {
    res.writeHead(response.statusCode, forwardedHeaders(response.headers));
    pipeline(response, byteLimit(16 * 1024 * 1024), res, () => {});
  });
  const deadline = setTimeout(() => upstream.destroy(new Error("preview_http_timeout")), 6500);
  upstream.on("close", () => clearTimeout(deadline));
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502).end();
    else res.destroy();
  });
  pipeline(req, byteLimit(256 * 1024), upstream, () => {});
});
proxy.on("connect", (_, socket) => socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"));
proxy.on("upgrade", (_, socket) => socket.destroy());

(async () => {
  let phase = "preview_browser_launch_failed";
  let browser;
  let completed = 0;
  let failedAction;
  const fixtureDiagnostics = process.env.PREVIEW_BROWSER_FIXTURE === "1";
  try {
    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    browser = await chromium.launch({
      executablePath:base + "/chromium", chromiumSandbox:true,
      // HTML form testing requires no GPU or software WebGL. Chromium's GPU
      // process aborts under the pinned Alpine image's nested sandbox policy.
      ignoreDefaultArgs:["--enable-unsafe-swiftshader"],
      args:["--disable-setuid-sandbox","--disable-gpu","--disable-software-rasterizer"],
      proxy:{server:"http://127.0.0.1:" + proxy.address().port, bypass:"<-loopback>"},
      headless:true, timeout:8000
    });
    phase = "preview_browser_navigation_failed";
    const context = await browser.newContext({ serviceWorkers:"block", acceptDownloads:false });
    const page = await context.newPage();
    context.on("page", other => { if (other !== page) void other.close().catch(() => {}); });
    page.setDefaultTimeout(3500);
    page.setDefaultNavigationTimeout(8000);
    const failures = new Set();
    page.on("response", response => {
      if(response.status() >= 400) failures.add(response.status());
    });
    page.on("requestfailed", () => failures.add("request_failed"));
    // Rendering the requested element is checked separately. A slow
    // deferred script must not make an otherwise loaded page unreachable.
    const initial = await page.goto(origin + "/", { waitUntil:"domcontentloaded" });
    if (!initial || initial.status() >= 400 || forwarded === 0) throw new Error("preview_document_unavailable");
    phase = "preview_browser_content_failed";
    for (const step of steps) {
      try {
        if (step.action === "navigate") {
          const destination = new URL(step.target, origin);
          if(destination.origin !== origin || destination.username || destination.password)
            throw new Error("invalid_navigation");
          await page.goto(destination.href, {waitUntil:"commit"});
        } else if (step.action === "click") {
          await page.getByRole(step.role,{name:step.target,exact:true}).click();
        } else if (step.action === "fill") {
          await page.getByLabel(step.target,{exact:true}).fill(step.value);
        } else {
          await page.getByText(step.target,{exact:true}).first().waitFor({state:"visible"});
        }
        completed++;
      } catch (error) {
        failedAction = step.action;
        if (fixtureDiagnostics) console.error(String(error).slice(0, 1200));
        break;
      }
    }
    const text = await page.locator("body").innerText();
    const current = new URL(page.url());
    if (current.origin !== origin) {
      phase = "preview_browser_origin_rejected";
      throw new Error("preview_navigation_ended");
    }
    console.log(JSON.stringify({completed, requested:steps.length, path:current.pathname,
      text:text.slice(0,4000), forwarded, failed_action:failedAction, failures:[...failures].slice(0,12)}));
  } catch (error) {
    if (fixtureDiagnostics) {
      console.error(String(error).slice(0, 1200));
      for (const name of ["memory.events", "pids.events"]) {
        try { console.error(name + " " + fs.readFileSync("/sys/fs/cgroup/" + name, "utf8").trim()); } catch {}
      }
    }
    console.log(JSON.stringify({error:phase, forwarded, completed, requested:steps.length, failed_action:failedAction}));
  } finally {
    if (browser) await browser.close().catch(() => {});
    proxy.closeAllConnections();
    proxy.close();
  }
})();
"""
