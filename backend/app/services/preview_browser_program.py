"""Fixed Playwright program run inside a pre-provisioned Node preview image."""

PROGRAM = r"""
const fs = require("node:fs");
const origin = "http://127.0.0.1:8080";
const base = "/opt/gateway-preview-browser";
if (!fs.existsSync(base + "/node_modules/playwright") || !fs.existsSync(base + "/chromium")) {
  console.log(JSON.stringify({error:"preview_browser_not_installed"}));
  process.exit(0);
}
const { chromium } = require(base + "/node_modules/playwright");
const steps = JSON.parse(fs.readFileSync(0, "utf8"));
(async () => {
  let phase = "preview_browser_launch_failed";
  let browser;
  try {
    browser = await chromium.launch({
      executablePath:base + "/chromium", chromiumSandbox:true, args:["--disable-setuid-sandbox"], headless:true, timeout:8000
    });
    phase = "preview_browser_navigation_failed";
    const context = await browser.newContext({ serviceWorkers:"block", acceptDownloads:false });
    await context.route("**/*", async route => {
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
        const response = await route.fetch({ maxRedirects:0, timeout:3500 });
        await route.fulfill({response});
      } catch {
        await route.abort().catch(() => {});
      }
    });
    await context.routeWebSocket("**/*", socket => socket.close());
    const page = await context.newPage();
    context.on("page", other => { if (other !== page) void other.close().catch(() => {}); });
    page.setDefaultTimeout(3500);
    page.setDefaultNavigationTimeout(5000);
    const failures = new Set();
    page.on("response", response => {
      if(response.status() >= 400) failures.add(response.status());
    });
    page.on("requestfailed", () => failures.add("request_failed"));
    // Rendering the requested element is checked separately. A slow
    // deferred script must not make an otherwise loaded page unreachable.
    await page.goto(origin + "/", { waitUntil:"commit" });
    phase = "preview_browser_content_failed";
    let completed = 0;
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
      } catch { break; }
    }
    const current = new URL(page.url());
    if(current.origin !== origin) throw new Error("preview_navigation_ended");
    const text = await page.locator("body").innerText();
    console.log(JSON.stringify({completed, requested:steps.length, path:current.pathname,
      title:(await page.title()).slice(0,200), text:text.slice(0,4000), failures:[...failures].slice(0,12)}));
  } catch {
    console.log(JSON.stringify({error:phase}));
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
})();
"""
