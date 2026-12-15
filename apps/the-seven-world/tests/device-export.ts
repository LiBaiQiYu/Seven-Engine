import { measure } from './device-probe';

// Loaded by the loopback diagnostic server only. Keep the file on the device.
const query = new URLSearchParams(location.search);
const seconds = Number(query.get('seconds') ?? 600);
const panel = document.createElement('aside');
panel.id = 'device-report';
panel.style.cssText =
  'position:fixed;z-index:9999;right:max(8px,env(safe-area-inset-right));top:32%;padding:8px;background:#102236;color:white;max-width:75vw;font:14px system-ui;overflow-wrap:anywhere';
document.body.append(panel);

async function collect() {
  panel.textContent = '采样中，请保持前台和方向不变 · ' + seconds + ' 秒';
  let timeout = 0;
  try {
    const report = await Promise.race([
      measure(seconds),
      new Promise<never>((_, reject) => {
        timeout = window.setTimeout(
          () => reject(Error('采样超时，请检查场景是否正常启动。')),
          (seconds + 120) * 1000,
        );
      }),
    ]);
    const link = document.createElement('a');
    link.download = 'seven-world-' + Date.now() + '.json';
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }),
    );
    link.style.color = 'white';
    link.textContent = '保存本机采样 JSON';
    panel.replaceChildren(link);
  } catch (error) {
    panel.textContent = '采样中止，请刷新重测。' + String(error);
    panel.dataset['failed'] = 'true';
  } finally {
    window.clearTimeout(timeout);
  }
}
void collect();
