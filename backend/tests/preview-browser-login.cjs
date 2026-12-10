/* Opt-in Chromium integration test. Runs entirely on loopback with fake accounts.
 * Run with: node backend/tests/preview-browser-login.cjs
 * Set CHROMIUM_PATH if using a system browser. */
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { once } = require('node:events');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const bootstrap = spawnSync('python3', ['-c',
  'import runpy,sys; print(runpy.run_path(sys.argv[1])["SANDBOX_BROWSER_MOCK"])',
  path.join(__dirname, '../app/services/preview_static_artifact.py')],
{ encoding: 'utf8' });
assert.equal(bootstrap.status, 0, bootstrap.stderr);
const prefix = '/preview/test-ticket/';
const report = [];
let expired = false;

async function serve(handler) {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, origin: 'http://127.0.0.1:' + server.address().port };
}

async function main() {
  const preview = await serve(async (req, res) => {
    if (req.url === prefix) {
      res.setHeader('Content-Type', 'text/html');
      res.end('<base href="' + prefix + '"><script>' + bootstrap.stdout + '</script>' + `
        <button id="login">Test sign-in</button><output></output><script>
        document.querySelector('button').onclick = async () => {
          const response = await fetch('/api/auth/login', {
            method: 'POST', credentials: 'include',
            headers: {'Content-Type':'application/json'}, body: '{}'
          });
          const data = await response.json();
          if (!response.ok) {
            document.querySelector('output').textContent = data.error;
            return;
          }
          const account = await fetch('/api/auth/me').then(r => r.json());
          document.querySelector('output').textContent = account.role;
        };
        </script>`);
      return;
    }
    const route = req.url.slice(prefix.length);
    report.push([req.method, route, req.headers.origin]);
    if (route === 'api/__gateway_preview_access__') {
      res.writeHead(expired ? 401 : 204, { 'Access-Control-Allow-Origin': 'null' });
      res.end();
      return;
    }
    if (expired) {
      res.writeHead(401).end();
      return;
    }
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Methods': 'POST,GET,OPTIONS',
        'Access-Control-Allow-Headers': 'content-type' }).end();
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'POST' && route === 'api/auth/login') {
      for await (const _ of req) {}
      res.end('{"ok":true}');
    } else if (route === 'api/auth/me') {
      res.end('{"role":"admin"}');
    } else {
      res.writeHead(404).end('{}');
    }
  });
  const gateway = await serve((_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end('<iframe sandbox="allow-scripts allow-forms" src="' + preview.origin + prefix + '"></iframe>');
  });

  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
    const page = await browser.newPage();
    await page.goto(gateway.origin);
    const frame = page.frameLocator('iframe');
    await frame.getByRole('button', { name: 'Test sign-in' }).click();
    await frame.getByText('admin', { exact: true }).waitFor();
    for (const [method, route] of [['OPTIONS', 'api/auth/login'], ['POST', 'api/auth/login'], ['GET', 'api/auth/me']]) {
      assert.ok(report.some(row => row.join(':') === [method, route, 'null'].join(':')));
    }

    expired = true;
    await frame.getByRole('button', { name: 'Test sign-in' }).click();
    await frame.getByText(/Preview session expired/).waitFor();
    assert.ok(report.some(row => row.join(':') === 'GET:api/__gateway_preview_access__:null'));
    console.log('PASS: opaque iframe login, admin session request, and expired preview diagnostic');
  } finally {
    await browser?.close();
    await Promise.all([preview.server, gateway.server].map(server => new Promise(resolve => server.close(resolve))));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
