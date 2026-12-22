// node tools/still.mjs <width> <samples> t1 t2 ...   writes out/still/*.jpg and a contact sheet
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { open } from './browser.mjs';
const [w, n, ...ts] = process.argv.slice(2).map(Number),
  dir = 'out/' + (process.env.OUT ?? 'still');
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
const { p, close } = await open(w, (u, b) => fs.writeFileSync(`${dir}/${u.slice(1)}`, b));
let i = 0;
for (const t of ts) {
  const ms = await p.evaluate(
    async ([t, n, f]) => {
      const a = performance.now(),
        { b } = await window.film.grab(t, n, 0.93);
      await fetch('/' + f, { method: 'POST', body: b });
      return performance.now() - a;
    },
    [t, n, `s${String(i++).padStart(3, '0')}.jpg`],
  );
  console.log(t, ms.toFixed(0) + 'ms');
}
await close();
if (ts.length > 1) {
  const c = ts.length > 9 ? 4 : ts.length > 4 ? 3 : 2;
  execFileSync('ffmpeg', [
    '-y',
    '-v',
    'error',
    '-i',
    `${dir}/s%03d.jpg`,
    '-vf',
    `scale=${Math.round(1920 / c / 2) * 2}:-2,tile=${c}x${Math.ceil(ts.length / c)}`,
    '-frames:v',
    '1',
    `out/${process.env.OUT ?? 'sheet'}.jpg`,
  ]);
}
