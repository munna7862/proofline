/**
 * Draws the demo video from what capture.ts kept. Needs ffmpeg on the PATH.
 *
 *   node scripts/demo-video/record.ts            -> .proofline/demo-video/proofline-demo.mp4
 *   node scripts/demo-video/record.ts --short    -> the 60-second cut, proofline-demo-60s.mp4
 *   add --voice to either                        -> fitted to the narration in .proofline/voice/ (voice.json), ...-voice.mp4 and its captions, .vtt
 *   node scripts/demo-video/record.ts --stills   -> only the last frame of each scene, to check the layout
 *
 * Every frame is drawn from a time, not recorded live, so a slow machine changes nothing in the video.
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, type Page } from 'playwright-core';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const WORK = fileURLToPath(new URL('../../.proofline/demo-video/', import.meta.url));
const FPS = 30;
const short = process.argv.includes('--short');
interface Voice { file: string; scenes: { seconds: number; speech: [number, number]; text: string }[] }
const voice: Voice | null = process.argv.includes('--voice') ? JSON.parse(readFileSync(join(HERE, 'voice.json'), 'utf8'))[short ? 'short' : 'full'] : null;
const name = `proofline-demo${short ? '-60s' : ''}${voice ? '-voice' : ''}`;
const FRAMES = join(WORK, `frames-${name}`);
const voiceFile = voice && fileURLToPath(new URL(`../../.proofline/voice/${voice.file}`, import.meta.url));
if (voiceFile && !existsSync(voiceFile)) throw new Error(`no narration at ${voiceFile}: read the text in voice.json aloud, or generate it, and save it there`);
const LEAD = 0.35; // the picture changes just before the voice speaks about it
const stillsOnly = process.argv.includes('--stills');
const steps = JSON.parse(readFileSync(join(WORK, 'capture', 'steps.json'), 'utf8'));

rmSync(FRAMES, { recursive: true, force: true });
mkdirSync(FRAMES, { recursive: true });
copyFileSync(join(HERE, 'scenes.html'), join(WORK, 'scenes.html')); // next to capture/, which it shows

/** Playwright runs these strings in the page, where scenes.html defines both functions. */
const show = (page: Page, scene: number, t: number) => page.evaluate(`show(${scene}, ${t})`) as Promise<string>;
const browser = await chromium.launch();
// The report as this product draws it, from the sample project's scan.
const report = await browser.newPage({ viewport: { width: 1100, height: 700 }, deviceScaleFactor: 2, colorScheme: 'light' });
await report.goto(pathToFileURL(join(WORK, 'before', '.proofline', 'report', 'index.html')).href);
await report.locator('#coverage').screenshot({ path: join(WORK, 'capture', 'coverage.png') });
await report.locator('.filter[data-filter="survived"]').click();
await report.locator('#proof').screenshot({ path: join(WORK, 'capture', 'slipped-before.png') });
await report.close();

async function open(): Promise<{ page: Page; seconds: number[] }> {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto(pathToFileURL(join(WORK, 'scenes.html')).href);
  return { page, seconds: await page.evaluate(`build(${JSON.stringify(steps)}, ${short}, ${JSON.stringify(voice?.scenes ?? null)})`) as number[] };
}

/** One entry per different picture: ffmpeg holds it until the next one. */
async function draw(page: Page, scene: number, seconds: number): Promise<string> {
  let last = '';
  let list = '';
  let held = 0;
  const frames = Math.round(seconds * FPS);
  await show(page, scene, 0);
  await page.evaluate('Promise.all([...document.images].map((image) => image.decode()))');
  const overflow = await page.evaluate(`[...document.querySelectorAll('.stage')].some((s) => s.scrollHeight > s.clientHeight + 1) || document.querySelector('.scene').scrollHeight > 1080`);
  if (overflow) console.warn(`scene ${scene}: content is taller than the frame`);
  for (let i = stillsOnly ? frames - 1 : 0; i < frames; i++) {
    const key = await show(page, scene, i / FPS);
    if (key !== last || !list) {
      if (list) list += `duration ${held / FPS}\n`;
      const file = `${String(scene).padStart(2, '0')}-${String(i).padStart(4, '0')}.png`;
      await page.screenshot({ path: join(FRAMES, file) });
      list += `file '${file}'\n`;
      held = 0;
      last = key;
    }
    held++;
  }
  return `${list}duration ${held / FPS}\n`;
}

/** WebVTT: short sentences share a caption, and each caption gets its share of the paragraph's time by length. */
function captions({ scenes }: Voice): string {
  const stamp = (t: number) => new Date(Math.round(t * 1000)).toISOString().slice(11, 23);
  let out = 'WEBVTT\n';
  let sceneStart = 0;
  for (const { seconds, speech, text } of scenes) {
    const parts: string[] = [];
    for (const sentence of text.split(/(?<=[.?]) /)) {
      if (parts.length && parts[parts.length - 1].length < 40) parts[parts.length - 1] += ` ${sentence}`;
      else parts.push(sentence);
    }
    let t = sceneStart + LEAD;
    for (const part of parts) {
      const end = t + (speech[1] - speech[0]) * part.length / parts.join('').length;
      out += `\n${stamp(t)} --> ${stamp(end)}\n${part}\n`;
      t = end;
    }
    sceneStart += seconds;
  }
  return out;
}

const pages = await Promise.all([open(), open(), open()]);
const seconds = pages[0].seconds;
const lists: string[] = [];
let next = 0;
await Promise.all(pages.map(async ({ page }) => {
  while (next < seconds.length) {
    const scene = next++;
    lists[scene] = await draw(page, scene, seconds[scene]);
  }
}));
await browser.close();

if (!stillsOnly) {
  const end = [...lists.join('').matchAll(/file '.*'\n/g)].pop()![0]; // the concat format drops the last duration without this
  writeFileSync(join(FRAMES, 'list.txt'), lists.join('') + end);
  const total = seconds.reduce((sum, s) => sum + s, 0);
  const out = join(WORK, `${name}.mp4`);
  // Each paragraph is cut from the narration and placed on its own scene, then set to a usual loudness for web video.
  const sound: string[] = [];
  if (voice && voiceFile) {
    writeFileSync(join(WORK, `${name}.vtt`), captions(voice));
    let start = 0;
    const parts = voice.scenes.map((scene, i) => {
      const [from, to] = [Math.max(0, scene.speech[0] - 0.08), scene.speech[1] + 0.12];
      const delay = Math.round((start + LEAD - (scene.speech[0] - from)) * 1000);
      if (LEAD + scene.speech[1] - scene.speech[0] > scene.seconds) throw new Error(`scene ${i}: the voice is longer than the scene`);
      start += scene.seconds;
      return `[1:a]atrim=${from}:${to},asetpts=PTS-STARTPTS,afade=t=in:d=0.03,adelay=${delay}[p${i}]`;
    });
    sound.push('-i', voiceFile, '-filter_complex',
      `${parts.join(';')};${parts.map((_, i) => `[p${i}]`).join('')}amix=inputs=${parts.length}:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=7,aresample=48000,apad[voice]`,
      '-map', '0:v', '-map', '[voice]', '-c:a', 'aac', '-b:a', '160k', '-ac', '2');
  }
  await new Promise<void>((done, fail) => {
    spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-i', join(FRAMES, 'list.txt'), ...sound, '-vf', `fps=${FPS},tpad=stop_mode=clone:stop_duration=1`, '-t', String(total), // tpad: the last picture must last to the end
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], { stdio: 'inherit' })
      .on('error', fail).on('close', (code) => code === 0 ? done() : fail(new Error(`ffmpeg exited ${code}`)));
  });
  console.log(`${out} (${total}s)`);
}
