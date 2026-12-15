import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';
import { runBrowserCheck } from './browser-check.mjs';

const app = new URL('../apps/the-seven-world/package.json', import.meta.url);
const script = "import '/tests/device-export.ts';";
if (process.argv.includes('--smoke')) {
  await runBrowserCheck(
    app,
    'index.html?seconds=2',
    script +
      `
 const panel=document.querySelector('#device-report');
 const done=async()=>{
 if(!panel.querySelector('a'))throw Error(panel.textContent);
 const data=await (await fetch(panel.querySelector('a').href)).json();
 if(data.backend!=='webgl2'||data.elapsedMs<2000||!data.intervalsMs.count||data.errors.length||data.emptyFrames)throw Error(JSON.stringify(data));
 await fetch('/__result/pass',{method:'POST',body:'Downloaded local JSON, '+data.intervalsMs.count+' frames'});
 };
 const observer=new MutationObserver(()=>{observer.disconnect();done().catch(error=>fetch('/__result/fail',{method:'POST',body:String(error)}))});
 observer.observe(panel,{childList:true});
 `,
  );
} else {
  const require = createRequire(app);
  const { createServer } = await import(pathToFileURL(require.resolve('vite')));
  const server = await createServer({
    root: fileURLToPath(new URL('.', app)),
    server: { host: '127.0.0.1', port: 5183, strictPort: true, hmr: false, open: false },
    plugins: [
      {
        name: 'ure-device-report',
        transformIndexHtml() {
          return [
            {
              tag: 'script',
              attrs: { type: 'module' },
              children: script,
              injectTo: 'head-prepend',
            },
          ];
        },
      },
    ],
  });
  await server.listen();
  for (const backend of ['webgl2', 'webgpu'])
    console.log(server.resolvedUrls.local[0] + '?backend=' + backend + '&gpuTiming=1&seconds=600');
}
