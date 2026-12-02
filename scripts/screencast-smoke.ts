/**
 * Smoke test for the screencast capture path.
 *
 *   node --experimental-strip-types scripts/screencast-smoke.ts
 *
 * Drives a few real interactions on a page that animates continuously, then
 * reports the measured frame rate. This exists so a regression back to a
 * slideshow is caught in seconds rather than after a three-minute journey.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  clickMouse,
  evaluate,
  installCursor,
  launchChrome,
  sleep,
  startScreencast,
  typeText,
} from './cdp.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const DIR = join(ROOT, '.explainer', 'smoke');

async function main(): Promise<void> {
  if (existsSync(DIR)) rmSync(DIR, { recursive: true, force: true });
  mkdirSync(DIR, { recursive: true });

  const chrome = await launchChrome({ width: 1600, height: 900, scale: 1.2 });
  await chrome.send('Page.enable');
  await chrome.send('Runtime.enable');
  await chrome.send('Emulation.setDeviceMetricsOverride', {
    width: 1600,
    height: 900,
    deviceScaleFactor: 1.2,
    mobile: false,
  });

  // A page with a moving element, so motion is guaranteed if capture works.
  await chrome.send('Page.navigate', {
    url: `data:text/html;charset=utf-8,${encodeURIComponent(`<html><body style="margin:0;background:#fff;font-family:system-ui">
      <div id="box" style="width:120px;height:120px;background:#0f62fe;position:absolute;top:100px;left:0"></div>
      <input id="field" placeholder="type here" style="position:absolute;top:400px;left:40px;font-size:24px;padding:8px" />
      <script>
        let x = 0;
        setInterval(() => { x = (x + 6) % 1200; document.getElementById('box').style.left = x + 'px'; }, 16);
      </script>
    </body></html>`)}`,
  });
  await sleep(700);
  await installCursor(chrome);

  const screencast = await startScreencast(chrome, { dir: DIR, maxWidth: 1920, maxHeight: 1080, quality: 80 });
  const startedAt = Date.now();

  // Real gestures while recording.
  await clickMouse(chrome, { x: 700, y: 300 }, { afterMs: 300 });
  await typeText(chrome, '#field', 'TN00VD1234');
  await sleep(600);
  await clickMouse(chrome, { x: 300, y: 200 }, { afterMs: 300 });
  await sleep(500);

  // A scrolling and a transition, the two things stills used to miss.
  await evaluate<void>(chrome, `window.scrollBy({ top: 200, behavior: 'smooth' }); return true;`);
  await sleep(700);

  const durationMs = Date.now() - startedAt;
  await screencast.stop();

  const files = readdirSync(DIR).filter((f) => f.endsWith('.jpg')).sort();
  const seconds = Math.max(0.001, durationMs / 1000);
  const fps = files.length / seconds;
  const sizes = files.map((f) => (statSize(join(DIR, f)) ?? 0)).filter((n) => n > 0);
  const distinct = new Set(sizes).size;

  console.log(`frames: ${files.length}`);
  console.log(`duration: ${seconds.toFixed(2)}s`);
  console.log(`measured fps: ${fps.toFixed(1)}`);
  console.log(`distinct frame sizes: ${distinct} (motion check)`);

  writeFileSync(
    join(DIR, 'smoke-report.json'),
    JSON.stringify({ frames: files.length, durationMs, fps, distinctSizes: distinct }, null, 2),
  );
  chrome.kill();

  if (files.length < 20) throw new Error('Too few frames captured: the screencast is not streaming');
  if (fps < 3) throw new Error(`Screencast delivered only ${fps.toFixed(1)} fps, which is a slideshow, not video`);
  if (distinct < 3) throw new Error('Frames are identical: nothing on screen was captured');
  console.log('Capture is live.');
}

function statSize(path: string): number | null {
  try {
    return statSync(path).size;
  } catch {
    return null;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
