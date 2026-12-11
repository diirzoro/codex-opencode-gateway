"""Fixed Playwright program run inside a pre-provisioned Node preview image."""

PROGRAM = r"""
const fs = require("node:fs");
const http = require("node:http");
const origin = "http://127.0.0.1:8080";
const base = "/opt/gateway-preview-browser";
if (!fs.existsSync(base + "/node_modules/playwright") || !fs.existsSync(base + "/chromium")) {
  console.log(JSON.stringify({error:"preview_browser_not_installed"}));
  process.exit(0);
}
const { chromium } = require(base + "/node_modules/playwright");
const steps = JSON.parse(fs.readFileSync(0, "utf8"));
const transportHeaders = new Set([
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
  "te", "trailer", "transfer-encoding", "upgrade", "content-length"
]);

// Use the same direct loopback HTTP path as the working Gateway relay.
// The backend address is fixed and redirects are left to the browser guard.
function requestPreview(target, method, browserHeaders, body) {
  return new Promise((resolve, reject) => {
    const headers = Object.fromEntries(Object.entries(browserHeaders)
      .filter(([name]) => !transportHeaders.has(name) && name !== "host"));
    headers["accept-encoding"] = "identity";
    if (body) headers["content-length"] = body.length;
    const request = http.request({
      hostname:"127.0.0.1", port:8080, path:target.pathname + target.search,
      method, headers, agent:false
    }, response => {
      const chunks = [];
      let size = 0;
      response.on("data", chunk => {
        size += chunk.length;
        if (size > 4 * 1024 * 1024) response.destroy(new Error("response_limit"));
        else chunks.push(chunk);
      });
      response.on("error", reject);
      response.on("end", () => {
        const headers = Object.fromEntries(Object.entries(response.headers)
          .filter(([name]) => !transportHeaders.has(name))
          .map(([name, value]) => [name, Array.isArray(value) ? value.join("\n") : value]));
        resolve({status:response.statusCode,headers,body:Buffer.concat(chunks)});
      });
    });
    const deadline = setTimeout(() => request.destroy(new Error("loopback_timeout")), 4500);
    request.on("close", () => clearTimeout(deadline));
    request.on("error", reject);
    if (body) request.end(body);
    else request.end();
  });
}
(async () => {
  let phase = "preview_browser_launch_failed";
  let browser;
  let completed = 0;
  let failedAction;
  let documentFailure;
  try {
    browser = await chromium.launch({
      executablePath:base + "/chromium", chromiumSandbox:true, args:["--disable-setuid-sandbox"], headless:true, timeout:8000
    });
    phase = "preview_browser_navigation_failed";
    const context = await browser.newContext({ serviceWorkers:"block", acceptDownloads:false });
    await context.route("**/*", async route => {
      let phase = "preview_browser_request_failed";
      try {
        const request = route.request();
        const target = new URL(request.url());
        // A navigation request can precede frame creation. Use the browser's
        // destination header to reject child-frame navigations without asking
        // Playwright for a frame that may not yet exist.
        const destination = request.headers()["sec-fetch-dest"];
        if (target.origin !== origin || target.username || target.password ||
            (request.isNavigationRequest() && ["iframe", "frame"].includes(destination))) {
          return await route.abort();
        }
        const body = request.postDataBuffer();
        if (body && body.length > 64 * 1024) return await route.abort();
        const headers = await request.allHeaders();
        phase = "preview_browser_loopback_failed";
        const response = await requestPreview(target, request.method(), headers, body);
        phase = "preview_browser_response_failed";
        await route.fulfill(response);
      } catch {
        if (route.request().isNavigationRequest()) documentFailure = phase;
        await route.abort().catch(() => {});
      }
    });
    await context.routeWebSocket("**/*", socket => socket.close());
    const page = await context.newPage();
    context.on("page", other => { if (other !== page) void other.close().catch(() => {}); });
    page.setDefaultTimeout(3500);
    page.setDefaultNavigationTimeout(6500);
    const failures = new Set();
    page.on("response", response => {
      if(response.status() >= 400) failures.add(response.status());
    });
    page.on("requestfailed", () => failures.add("request_failed"));
    // Rendering the requested element is checked separately. A slow
    // deferred script must not make an otherwise loaded page unreachable.
    try {
      const initial = await page.goto(origin + "/", { waitUntil:"commit" });
      if (!initial || initial.status() >= 400) throw new Error("preview_document_unavailable");
    } catch (error) {
      if (documentFailure) phase = documentFailure;
      throw error;
    }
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
      } catch { failedAction = step.action; break; }
    }
    const text = await page.locator("body").innerText();
    const current = new URL(page.url());
    if (current.origin !== origin) {
      phase = "preview_browser_origin_rejected";
      throw new Error("preview_navigation_ended");
    }
    console.log(JSON.stringify({completed, requested:steps.length, path:current.pathname,
      text:text.slice(0,4000), failed_action:failedAction, failures:[...failures].slice(0,12)}));
  } catch {
    console.log(JSON.stringify({error:documentFailure || phase, completed, requested:steps.length, failed_action:failedAction}));
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
})();
"""
