// ONLY=0,1 (same <workers> as the first render: it sets the segment length) re-renders just those segments and joins them with the ones already in <out>.parts.
// node tools/render.mjs <width> <fps> <samples> <workers> <out.mp4>: independent frame ranges rendered side by side, then joined.
import fs from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import { open } from './browser.mjs';
const [w, fps, n, k] = process.argv.slice(2, 6).map(Number),
  out = process.argv[6],
  dir = out + '.parts';
if (!process.env.ONLY) fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
const t0 = Date.now();
let done = 0,
  total = 0,
  queue = null;
async function worker(id) {
  let ff = null,
    wait = null;
  const { p, close } = await open(w, (u, b) => {
    if (u === '/events') {
      fs.writeFileSync('out/events.json', b);
      return;
    }
    if (!ff.stdin.write(b)) return new Promise((r) => ff.stdin.once('drain', r));
  });
  if (!queue) {
    const D = await p.evaluate('film.DURATION');
    if (!queue) {
      total = Math.round(D * fps);
      const m = k * 5;
      queue = [...Array(m)].map((_, i) => [i, Math.round((i * total) / m), Math.round(((i + 1) * total) / m)]);
      if (process.env.ONLY) queue = queue.filter((q) => process.env.ONLY.split(',').includes(String(q[0])));
    }
  }
  while (queue.length) {
    const [i, a, b] = queue.shift();
    ff = spawn(
      'ffmpeg',
      [
        '-y',
        '-v',
        'error',
        '-f',
        'image2pipe',
        '-c:v',
        'mjpeg',
        '-framerate',
        String(fps),
        '-i',
        '-',
        '-vf',
        'scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p',
        '-c:v',
        'libx264',
        '-preset',
        'medium',
        '-crf',
        w < 1000 ? '20' : '15',
        '-colorspace',
        'bt709',
        '-color_primaries',
        'bt709',
        '-color_trc',
        'bt709',
        `${dir}/${String(i).padStart(3, '0')}.mp4`,
      ],
      { stdio: ['pipe', 'inherit', 'inherit'] },
    );
    wait = new Promise((r) => ff.on('close', r));
    for (let f = a; f < b; f++) {
      await p.evaluate(
        async ([t, n]) => {
          const { b } = await window.film.grab(t, n, 0.98);
          await fetch('/f', { method: 'POST', body: b });
        },
        [f / fps, n],
      );
      if (++done % 150 === 0) console.log(`${done}/${total} ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    }
    ff.stdin.end();
    const c = await wait;
    if (c) throw new Error('ffmpeg ' + c);
  }
  await close();
}
await Promise.all([...Array(k)].map((_, i) => worker(i)));
fs.writeFileSync(
  `${dir}/list.txt`,
  fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.mp4'))
    .sort()
    .map((f) => `file '${f}'`)
    .join('\n'),
);
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-i', `${dir}/list.txt`, '-c', 'copy', '-movflags', '+faststart', out]);
console.log(`done ${done} frames in ${((Date.now() - t0) / 1000).toFixed(0)}s -> ${out}`);
