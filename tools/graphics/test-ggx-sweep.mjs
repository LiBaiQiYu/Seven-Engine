import { checkMotion } from './specular-motion.mjs';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runBrowserCheck } from '../browser-check.mjs';

const motion = process.argv.includes('--motion');
await runBrowserCheck(
  new URL('../../apps/playground/package.json', import.meta.url),
  'tests/ggx-sweep.html' + (motion ? '?motion=1' : ''),
  '',
  120000,
  '1024,720',
  {
    onResult(data) {
      const capture = JSON.parse(data);
      const result = motion ? capture.runs : capture;
      mkdirSync('dist/graphics', { recursive: true });
      const dir = mkdtempSync('dist/graphics/G001-sweep-');
      console.log(dir);
      for (const row of result) {
        writeFileSync(
          dir + '/' + row.backend + (motion ? '-' + row.size + '-' + row.distance : '') + '.png',
          row.image.split(',')[1],
          'base64',
        );
        delete row.image;
        console.log(
          row.backend,
          row.size,
          row.distance,
          row.rows.map((x) => [x.r, x.maxStep]),
        );
      }
      writeFileSync(dir + '/metrics.json', JSON.stringify(capture, null, 2) + '\n');
      if (motion) {
        console.log(capture.transition);
        checkMotion(result);
      }
    },
  },
);
