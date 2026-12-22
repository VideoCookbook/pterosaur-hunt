import { chromium } from 'playwright-core';
import { serve } from './serve.mjs';
export async function open(width, onPost) {
  const { s, port } = await serve(0, onPost),
    b = await chromium.launch({
      channel: 'chromium',
      headless: true,
      args: [
        ...(process.platform === 'darwin' ? ['--use-angle=metal'] : []),
        '--enable-gpu',
        '--ignore-gpu-blocklist',
        '--disable-gpu-watchdog',
      ],
    });
  const p = await b.newPage({ viewport: { width: 640, height: 360 } });
  p.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) console.log('[page]', m.text().slice(0, 1500));
  });
  p.on('pageerror', (e) => {
    console.log('[pageerror]', e.stack);
  });
  const t = Date.now();
  await p.goto(`http://127.0.0.1:${port}/?capture&w=${width}`);
  await p.waitForFunction('window.ready===true', null, { timeout: 240000 });
  console.log('loaded in', ((Date.now() - t) / 1000).toFixed(1), 's');
  return {
    p,
    close: async () => {
      await b.close();
      s.close();
    },
  };
}
