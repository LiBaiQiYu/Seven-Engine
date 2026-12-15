import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { URL, fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout, clearTimeout } from 'node:timers';

export async function runBrowserCheck(
  app,
  page,
  runner,
  timeout = 45000,
  windowSize = '1440,900',
  { dpr, lowPower = false } = {},
) {
  const require = createRequire(app);
  const { createServer } = await import(pathToFileURL(require.resolve('vite')));
  const chrome =
    process.env.CHROME_PATH ||
    [
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
    ].find((path) => existsSync(path));
  if (!chrome) throw new Error('Set CHROME_PATH to a Chrome or Edge executable.');

  const { promise, resolve, reject } = Promise.withResolvers();
  const server = await createServer({
    root: dirname(fileURLToPath(app)),
    server: { host: '127.0.0.1', port: 0, strictPort: false, open: false, hmr: false },
    plugins: [
      {
        name: 'ure-parity-test',
        transformIndexHtml() {
          return [
            {
              tag: 'script',
              attrs: { type: 'module' },
              children: runner,
              injectTo: page === 'parity.html' ? 'body' : 'head-prepend',
            },
          ];
        },
        configureServer(vite) {
          vite.middlewares.use('/__result', (req, res) => {
            let data = '';
            req.on('data', (chunk) => {
              data += chunk;
            });
            req.on('end', () => {
              res.end();
              if (req.url === '/pass') resolve(data);
              else reject(new Error(data));
            });
          });
        },
      },
    ],
  });
  const profile = mkdtempSync(join(tmpdir(), 'ure-test-'));
  let browser, timer;
  try {
    await server.listen();
    const url = new URL(page, server.resolvedUrls.local[0]);
    browser = spawn(
      chrome,
      [
        '--headless=new',
        '--no-first-run',
        '--no-default-browser-check',
        '--user-data-dir=' + profile,
        '--window-size=' + windowSize,
        ...(dpr ? ['--force-device-scale-factor=' + dpr] : []),
        ...(lowPower ? ['--force-low-power-gpu'] : []),
        url.href,
      ],
      { windowsHide: true, stdio: 'ignore' },
    );
    browser.on('error', reject);
    browser.once('exit', (code) => reject(new Error('Browser closed: ' + code)));
    timer = setTimeout(() => reject(new Error('Browser check timed out: ' + page)), timeout);
    console.log('PASS', await promise);
  } finally {
    clearTimeout(timer);
    if (browser?.exitCode === null && browser.pid) {
      await new Promise((done) => {
        browser.once('exit', done);
        browser.kill();
      });
    }
    await server.close();
    if (dirname(profile) === tmpdir())
      rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}
