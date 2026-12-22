// node tools/film.mjs [width] [fps] [samples] [workers]: the whole film with sound, written to out/the-pterosaur-hunt.mp4
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const [width = 1920, fps = 30, samples = 8, workers = 3] = process.argv.slice(2);
const run = (cmd, ...args) => execFileSync(cmd, args.map(String), { stdio: 'inherit' });
fs.mkdirSync('out', { recursive: true });

run('node', 'tools/render.mjs', width, fps, samples, workers, 'out/video.mp4');
run('node', 'tools/events.mjs');
run('node', 'tools/audio.mjs', 'out/audio.wav');
// Bring the mix to about -14 LUFS. The limiter works on a 4x oversampled signal so that no peak clips after encoding.
const master = 'volume=4.5dB,aresample=192000,alimiter=limit=0.82:attack=3:release=120:level=disabled,aresample=48000';
run('ffmpeg', '-y', '-v', 'error', '-i', 'out/audio.wav', '-af', master, 'out/audio_master.wav');
run(
  'ffmpeg',
  '-y',
  '-v',
  'error',
  '-i',
  'out/video.mp4',
  '-i',
  'out/audio_master.wav',
  '-c:v',
  'copy',
  '-c:a',
  'aac',
  '-b:a',
  '256k',
  '-shortest',
  '-movflags',
  '+faststart',
  'out/the-pterosaur-hunt.mp4',
);
console.log('out/the-pterosaur-hunt.mp4');
