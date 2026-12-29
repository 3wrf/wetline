/** Shrinks the CC0 lofi tracks in assets-src/music to streaming size, all at the same loudness. */
import { execFile } from 'node:child_process';
import { mkdirSync, readdirSync } from 'node:fs';
import { promisify } from 'node:util';
const run = promisify(execFile), src = 'assets-src/music', out = 'client/public/music';
mkdirSync(out, { recursive: true });
await Promise.all(readdirSync(src).filter((f) => f.endsWith('.mp3')).map((f) => run('ffmpeg', ['-v', 'error', '-y', '-i', `${src}/${f}`, '-map', '0:a', '-map_metadata', '-1', '-af', 'loudnorm=I=-17:TP=-1.5', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '96k', `${out}/${f}`])));
