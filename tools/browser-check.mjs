import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { URL, fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout, clearTimeout } from 'node:timers';

const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
];

const MAX_STDERR_BYTES = 4096;

/** Resolve a Chrome/Chromium/Edge binary across Windows, macOS, and Linux CI runners. */
export function resolveChromeExecutable(env = process.env, exists = existsSync) {
  if (env.CHROME_PATH) {
    return exists(env.CHROME_PATH) ? env.CHROME_PATH : null;
  }
  return CHROME_CANDIDATES.find((candidate) => exists(candidate)) ?? null;
}

/** Build deterministic headless Chromium flags, optionally enabling SwiftShader software rendering. */
export function buildBrowserLaunchArgs({
  url,
  profile,
  windowSize = '1440,900',
  dpr,
  lowPower = false,
  software = false,
  noSandbox = false,
  platform = process.platform,
  extraArgs = [],
}) {
  const args = [
    '--headless=new',
    '--no-first-run',
    '--no-default-browser-check',
    '--user-data-dir=' + profile,
    '--window-size=' + windowSize,
  ];
  if (dpr) args.push('--force-device-scale-factor=' + dpr);
  if (lowPower) args.push('--force-low-power-gpu');
  if (software) {
    args.push(
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--enable-unsafe-webgpu',
      '--disable-dev-shm-usage',
    );
    if (platform === 'linux') {
      args.push('--enable-features=Vulkan');
    }
  }
  if (noSandbox || (platform === 'linux' && process.env.CI === 'true')) {
    if (!args.includes('--disable-dev-shm-usage')) args.push('--disable-dev-shm-usage');
    args.push('--no-sandbox', '--disable-setuid-sandbox');
  }
  if (Array.isArray(extraArgs) && extraArgs.length > 0) {
    args.push(...extraArgs);
  }
  args.push(url);
  return args;
}

function appendTail(current, chunk) {
  const combined = current + chunk;
  return combined.length > MAX_STDERR_BYTES ? combined.slice(-MAX_STDERR_BYTES) : combined;
}

export async function runBrowserCheck(
  app,
  page,
  runner,
  timeout = 45000,
  windowSize = '1440,900',
  {
    dpr,
    lowPower = false,
    software = process.env.URE_BROWSER_SOFTWARE === '1',
    noSandbox = process.env.CI === 'true',
    extraArgs = [],
    onResult = (data) => console.log('PASS', data),
  } = {},
) {
  const require = createRequire(app);
  const { createServer } = await import(pathToFileURL(require.resolve('vite')));
  const chrome = resolveChromeExecutable();
  const manual = process.env.URE_BROWSER_MANUAL === '1';
  if (!manual && !chrome) {
    throw new Error('Set CHROME_PATH to a Chrome or Edge executable.');
  }

  const injectRunner = typeof runner === 'string' && runner.trim().length > 0;
  const pagePath = page.split('?')[0];
  const { promise, resolve, reject } = Promise.withResolvers();
  const server = await createServer({
    root: dirname(fileURLToPath(app)),
    server: { host: '127.0.0.1', port: 0, strictPort: false, open: false, hmr: false },
    plugins: [
      {
        name: 'ure-parity-test',
        transformIndexHtml() {
          // Both backends must see the same DPR before either app module initializes.
          const setup =
            manual && pagePath === 'parity.html'
              ? [
                  {
                    tag: 'script',
                    injectTo: 'head-prepend',
                    children:
                      "Object.defineProperty(globalThis,'devicePixelRatio',{configurable:true,value:1});",
                  },
                ]
              : [];
          if (!injectRunner) return setup;
          return [
            ...setup,
            {
              tag: 'script',
              attrs: { type: 'module' },
              children: runner,
              injectTo: pagePath === 'parity.html' ? 'body' : 'head-prepend',
            },
          ];
        },
        configureServer(vite) {
          vite.middlewares.use('/__result', (req, res) => {
            // A previous Vite tab may reconnect when the port is reused.
            if (
              manual &&
              req.headers.referer?.split('?')[0] !==
                new URL(pagePath, vite.resolvedUrls.local[0]).href.split('?')[0]
            ) {
              res.writeHead(409).end();
              return;
            }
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
  const profile = manual ? undefined : mkdtempSync(join(tmpdir(), 'ure-test-'));
  let browser, timer;
  let stderrTail = '';
  try {
    await server.listen();
    const url = new URL(page, server.resolvedUrls.local[0]);
    if (manual) {
      console.log(
        'Open in a local browser:',
        url.href,
        pagePath === 'parity.html' ? '(test page DPR 1)' : '(unmanaged viewport and GPU)',
      );
    } else {
      const args = buildBrowserLaunchArgs({
        url: url.href,
        profile,
        windowSize,
        dpr,
        lowPower,
        software,
        noSandbox,
        extraArgs,
      });
      browser = spawn(chrome, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      browser.stderr?.on('data', (chunk) => {
        stderrTail = appendTail(stderrTail, String(chunk));
      });
      browser.on('error', reject);
      browser.once('exit', (code) => {
        const detail = stderrTail.trim();
        reject(new Error(`Browser closed: ${code}${detail ? `\n${detail}` : ''}`));
      });
    }
    timer = setTimeout(() => {
      const detail = stderrTail.trim();
      reject(new Error(`Browser check timed out: ${page}${detail ? `\n${detail}` : ''}`));
    }, timeout);
    await onResult(await promise);
  } finally {
    clearTimeout(timer);
    if (browser?.exitCode === null && browser.pid) {
      await new Promise((done) => {
        browser.once('exit', done);
        browser.kill();
      });
    }
    await server.close();
    if (profile && dirname(profile) === tmpdir()) {
      // Edge subprocesses can retain locks briefly after the browser exits.
      await rm(profile, { recursive: true, force: true, maxRetries: 8 });
    }
  }
}
