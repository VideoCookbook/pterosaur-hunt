// Samples the film into out/events.json for the sound track: shot, speed, distance, footfalls and the moment of the catch.
import fs from 'node:fs';
import { open } from './browser.mjs';
const { p, close } = await open(320, (u, b) => fs.writeFileSync('out/events.json', b));
console.log(
  await p.evaluate(async () => {
    const { film: F, DURATION, SHOTS, THREE: T } = window.film,
      S = new T.Vector3(-0.47, 0.5, -0.88).normalize(),
      rows = [],
      feet = [],
      prev = [],
      R = 60;
    let grab = 0;
    for (let i = 0; i < DURATION * R; i++) {
      const t = i / R,
        o = F.update(t),
        c = F.camera.position,
        sp = F.pv.length() ? 1 : 1;
      rows.push([o.w, o.shot, F.film, F.ptero.group.position.distanceTo(c)].map((x) => +(+x || 0).toFixed(3)));
      const v = i && rows[i - 1][1] === o.shot ? F.pp.distanceTo(F._l) * R : 0;
      F._l = F.pp.clone();
      rows[i][2] = +v.toFixed(2);
      F.prey.forEach((_, j) => {
        const k = F.track(j, o.w),
          n = Math.floor(k.cyc * 2);
        if (k.run > 0.1 && prev[j] !== undefined && n !== prev[j] && !(j === 0 && o.w > 49) && i && rows[i - 1][1] === o.shot) {
          const d = Math.hypot(k.x - c.x, k.z - c.z, c.y - 2);
          const e = new T.Vector3(k.x, 2, k.z).project(F.camera);
          feet.push([+t.toFixed(3), +d.toFixed(1), +Math.max(-1, Math.min(1, e.x || 0)).toFixed(2)]);
        }
        prev[j] = n;
      });
      if (!grab && o.w >= 49 && o.shot === 7) grab = t;
    }
    await fetch('/events', { method: 'POST', body: JSON.stringify({ R, DURATION, SHOTS, rows, feet, grab }) });
    const sh = [];
    for (let w = 41; w < 43; w += 0.2) {
      F.updatePtero(w);
      const q = F.pp,
        k = (q.y - 2.2) / S.y,
        t = F.track(0, 40);
      sh.push([w.toFixed(1), (q.x - S.x * k - t.x).toFixed(1), (q.z - S.z * k - t.z).toFixed(1)].join(' '));
    }
    return JSON.stringify({ grab, feet: feet.length, sh });
  }),
);
await close();
