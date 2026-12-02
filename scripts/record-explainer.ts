/**
 * Records a real, moving walkthrough of one motorcycle's visit.
 *
 *   npm run explainer
 *
 * Unlike the earlier stills-based version, this streams Chrome's screencast for
 * the whole run and drives every action through the input pipeline, so clicks,
 * typing, scrolling and page transitions are all captured on camera. The script
 * creates a brand new vehicle at the gate, then follows that same bike through
 * each role until the job is closed.
 *
 * Every action maps to a row of RE Account Overview - Sheet1.csv.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  centreOf,
  centreOfText,
  clickMouse,
  evaluate,
  installCursor,
  isOnScreen,
  launchChrome,
  pressKey,
  revealElement,
  setCaption,
  sleep,
  startScreencast,
  typeText,
  wheelScroll,
  type ChromeSession,
  type Point,
  type Screencast,
} from './cdp.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const WORK = join(ROOT, '.explainer');
const FRAMES = join(WORK, 'frames');
const OUT = join(ROOT, 'explainer-walkthrough.mp4');
const APP = process.env.EXPLAINER_URL ?? 'http://localhost:4000';
/** Set EXPLAINER_MANAGE_SERVER=0 when the app is already running elsewhere. */
const MANAGE_SERVER = process.env.EXPLAINER_MANAGE_SERVER !== '0';

const WIDTH = 1600;
const HEIGHT = 900;
const SCALE = 1.2; // 1600x900 at 1.2 captures 1920x1080.

interface DemoUser {
  userId: string;
  name: string;
  role: string;
  centreId: string;
  centreName?: string;
}

interface StepRecord {
  title: string;
  caption: string;
  startMs: number;
  endMs: number;
  ok: boolean;
}

const steps: StepRecord[] = [];
const warnings: string[] = [];

function resetWorkDir(): void {
  if (existsSync(WORK)) rmSync(WORK, { recursive: true, force: true });
  mkdirSync(FRAMES, { recursive: true });
}

/** Starts the API and static client, and returns a stop function. */
function startServer(): () => void {
  const child = spawn('node', ['--experimental-strip-types', 'server/src/index.ts'], {
    cwd: ROOT,
    env: { ...process.env, PORT: '4000' },
    stdio: 'ignore',
    detached: false,
  });
  return () => {
    child.kill('SIGTERM');
    setTimeout(() => child.kill('SIGKILL'), 800);
  };
}

/** Builds the client so the recording always shows the current UI. */
function buildClient(): void {
  console.log('Building the client...');
  const result = spawnSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit' });
  if (result.status !== 0) throw new Error('The client build failed, so the video was not recorded');
}

async function waitForApp(attempts = 60): Promise<void> {
  for (let i = 0; i < attempts; i += 1) {
    const ok = await fetch(`${APP}/api/health`)
      .then((r) => r.ok)
      .catch(() => false);
    if (ok) return;
    await sleep(500);
  }
  throw new Error(`The app did not become ready at ${APP}`);
}

async function api<T>(path: string, userId: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${APP}/api${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'X-User-Id': userId, ...(init?.headers ?? {}) },
  });
  const payload = (await res.json()) as { ok: boolean; data?: T; error?: { message: string } };
  if (!payload.ok) throw new Error(`${path}: ${payload.error?.message ?? 'request failed'}`);
  return payload.data as T;
}

/** Polls the page until its text contains the expected phrase. */
async function waitForText(chrome: ChromeSession, needle: string, timeoutMs = 9000): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const found = await evaluate<boolean>(
      chrome,
      `return document.body.innerText.toLowerCase().includes(${JSON.stringify(needle.toLowerCase())});`,
    );
    if (found) return true;
    await sleep(180);
  }
  return false;
}

/** Waits for a condition, so the recording paces itself on the app not on sleeps. */
async function waitFor(chrome: ChromeSession, expr: string, timeoutMs = 9000): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const ok = await evaluate<boolean>(chrome, `return Boolean(${expr});`).catch(() => false);
    if (ok) return true;
    await sleep(160);
  }
  return false;
}

// ---------------------------------------------------------------------------
// Driver: visible gestures only
// ---------------------------------------------------------------------------

class Driver {
  cursor: Point = { x: WIDTH - 220, y: HEIGHT - 130 };
  readonly chrome: ChromeSession;
  private startedAt = Date.now();

  constructor(chrome: ChromeSession) {
    this.chrome = chrome;
  }

  begin(): void {
    this.startedAt = Date.now();
  }

  now(): number {
    return Date.now() - this.startedAt;
  }

  async caption(text: string): Promise<void> {
    await setCaption(this.chrome, text);
  }

  async clearCaption(): Promise<void> {
    await setCaption(this.chrome, '');
  }

  /** Clicks the first visible control whose text matches, scrolling it into view. */
  async click(text: string, options: { tag?: string; afterMs?: number } = {}): Promise<boolean> {
    const tag = options.tag ?? 'button,a,[role="tab"],[role="menuitem"],[role="option"]';
    // Any navigation during the run removes the injected layer, so re-add it
    // before a pointer is drawn.
    await installCursor(this.chrome);
    let point = await centreOfText(this.chrome, text, tag);
    if (!point) point = await centreOfText(this.chrome, text, '*');
    if (!point) {
      warnings.push(`nothing labelled "${text}"`);
      console.warn(`  warning: nothing labelled "${text}"`);
      return false;
    }
    if (!(await isOnScreen(this.chrome, point))) {
      await wheelScroll(this.chrome, point.x, HEIGHT / 2, point.y > 0 ? 260 : -260, 6);
      await sleep(280);
      const again = await centreOfText(this.chrome, text, tag);
      if (again) point = again;
    }
    this.cursor = await clickMouse(this.chrome, point, { from: this.cursor, afterMs: options.afterMs ?? 480 });
    return true;
  }

  /** Clicks the nth identical control, for repeated buttons like "Pass". */
  async clickNth(text: string, index: number, options: { tag?: string; afterMs?: number } = {}): Promise<boolean> {
    const tag = options.tag ?? 'button';
    await installCursor(this.chrome);
    const point = await evaluate<Point | null>(
      this.chrome,
      `
      const wanted = ${JSON.stringify(text)}.toLowerCase();
      const nodes = Array.from(document.querySelectorAll(${JSON.stringify(tag)})).filter(
        (n) => (n.textContent || '').trim().toLowerCase() === wanted && n.getBoundingClientRect().width > 0
      );
      const el = nodes[${index}];
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    `,
    );
    if (!point) {
      warnings.push(`occurrence ${index} of "${text}" not found`);
      return false;
    }
    if (!(await isOnScreen(this.chrome, point))) {
      await wheelScroll(this.chrome, point.x, HEIGHT / 2, point.y > 0 ? 300 : -300, 6);
      await sleep(240);
      const again = await evaluate<Point | null>(
        this.chrome,
        `
        const wanted = ${JSON.stringify(text)}.toLowerCase();
        const nodes = Array.from(document.querySelectorAll(${JSON.stringify(tag)})).filter(
          (n) => (n.textContent || '').trim().toLowerCase() === wanted && n.getBoundingClientRect().width > 0
        );
        const el = nodes[${index}];
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      `,
      );
      if (again) {
        this.cursor = await clickMouse(this.chrome, again, { from: this.cursor, afterMs: options.afterMs ?? 260 });
        return true;
      }
    }
    this.cursor = await clickMouse(this.chrome, point, { from: this.cursor, afterMs: options.afterMs ?? 260 });
    return true;
  }

  /** Clicks the centre of the first match for a selector. */
  async clickSelector(selector: string, options: { afterMs?: number } = {}): Promise<boolean> {
    await installCursor(this.chrome);
    let point = await centreOf(this.chrome, selector);
    if (!point) {
      warnings.push(`selector ${selector} not found`);
      return false;
    }
    if (!(await isOnScreen(this.chrome, point))) {
      await revealElement(this.chrome, selector);
      const again = await centreOf(this.chrome, selector);
      if (again) point = again;
    }
    this.cursor = await clickMouse(this.chrome, point, { from: this.cursor, afterMs: options.afterMs ?? 420 });
    return true;
  }

  /** Clicks the menu item or button whose exact text matches, for user switching. */
  async clickExact(text: string, options: { afterMs?: number } = {}): Promise<boolean> {
    await installCursor(this.chrome);
    const point = await evaluate<Point | null>(
      this.chrome,
      `
      const wanted = ${JSON.stringify(text)}.toLowerCase();
      const nodes = Array.from(document.querySelectorAll('button,a,[role="menuitem"]')).filter(
        (n) => (n.textContent || '').trim().toLowerCase() === wanted && n.getBoundingClientRect().width > 0
      );
      const el = nodes[0];
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    `,
    );
    if (!point) {
      warnings.push(`exact label "${text}" not found`);
      return false;
    }
    this.cursor = await clickMouse(this.chrome, point, { from: this.cursor, afterMs: options.afterMs ?? 460 });
    return true;
  }

  /**
   * Chooses a Radix select option by the label it is sitting under. Radix renders
   * a hidden native select, so the value can be set reliably and then confirmed
   * with the visible trigger, keeping the interaction on camera.
   */
  async selectOption(fieldLabel: string, optionLabel: string): Promise<boolean> {
    await installCursor(this.chrome);
    const wanted = fieldLabel.toLowerCase();
    const trigger = await evaluate<Point | null>(
      this.chrome,
      `
      var labels = Array.prototype.slice.call(document.querySelectorAll('label'));
      var label = labels.filter(function (l) {
        return (l.textContent || '').trim().toLowerCase().indexOf(${JSON.stringify(wanted)}) === 0;
      })[0];
      if (!label) return null;
      var container = label.parentElement;
      var btn = container ? container.querySelector('[role="combobox"], button') : null;
      if (!btn) return null;
      btn.scrollIntoView({ block: 'center' });
      var r = btn.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    `,
    );
    if (!trigger) {
      warnings.push(`select "${fieldLabel}" not found`);
      return false;
    }
    await sleep(280);
    this.cursor = await clickMouse(this.chrome, trigger, { from: this.cursor, afterMs: 560 });
    const opened = await waitFor(this.chrome, `document.querySelectorAll('[role="option"]').length > 0`, 5000);
    if (!opened) {
      warnings.push(`options for "${fieldLabel}" never opened`);
      return false;
    }
    return this.click(optionLabel, { afterMs: 560 });
  }

  /** Clicks a job tile by registration, scrolling the queue to find it. */
  async clickJobByPlate(plate: string, options: { afterMs?: number } = {}): Promise<boolean> {
    await installCursor(this.chrome);
    const locate = `
      var tiles = Array.prototype.slice.call(document.querySelectorAll('button')).filter(function (b) {
        var t = (b.textContent || '').trim();
        var r = b.getBoundingClientRect();
        return /^[A-Z]{2}[0-9]{2}[A-Z]{1,3}[0-9]{3,4}/.test(t) && r.width > 0;
      });
      var hit = tiles.filter(function (b) { return (b.textContent || '').indexOf(${JSON.stringify(plate)}) >= 0; })[0];
      if (!hit) return null;
      var r = hit.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, visible: r.top > 60 && r.bottom < window.innerHeight };
    `;
    // Ask the browser to scroll the tile into its own scroller; this works for any
    // nested overflow container without guessing which element scrolls.
    const found = await evaluate<boolean>(
      this.chrome,
      `
      var tiles = Array.prototype.slice.call(document.querySelectorAll('button')).filter(function (b) {
        return (b.textContent || '').indexOf(${JSON.stringify(plate)}) >= 0 && b.getBoundingClientRect().width > 0;
      });
      if (!tiles.length) return false;
      tiles[0].scrollIntoView({ block: 'center' });
      return true;
    `,
    );
    if (!found) {
      warnings.push(`job tile for ${plate} is not in the list`);
      return false;
    }
    await sleep(420);
    const point = await evaluate<Point | null>(this.chrome, locate);
    if (!point) {
      warnings.push(`job tile for ${plate} could not be measured`);
      return false;
    }
    this.cursor = await clickMouse(this.chrome, point, { from: this.cursor, afterMs: options.afterMs ?? 950 });
    return true;
  }

  /** Clicks the job tile whose text starts with a registration number. */
  async clickJobTile(index = 0, options: { afterMs?: number } = {}): Promise<boolean> {
    await installCursor(this.chrome);
    const point = await evaluate<Point | null>(
      this.chrome,
      `
      var tiles = Array.prototype.slice.call(document.querySelectorAll('aside button, .overflow-y-auto button')).filter(function (b) {
        var t = (b.textContent || '').trim();
        var r = b.getBoundingClientRect();
        return /^[A-Z]{2}[0-9]{2}[A-Z]{1,3}[0-9]{3,4}/.test(t) && r.width > 0;
      });
      var el = tiles[${index}];
      if (!el) return null;
      el.scrollIntoView({ block: 'center' });
      var r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    `,
    );
    if (!point) {
      warnings.push(`no job tile at index ${index}`);
      return false;
    }
    this.cursor = await clickMouse(this.chrome, point, { from: this.cursor, afterMs: options.afterMs ?? 900 });
    return true;
  }

  /** Clicks a person's name in a menu or the login grid. The menu lists every
   * staff member in a scroll container, so the target is scrolled into view and
   * re-measured before the pointer moves, otherwise the click lands outside the
   * menu on a name that is below the fold.
   */
  async clickPerson(name: string, options: { afterMs?: number } = {}): Promise<boolean> {
    await installCursor(this.chrome);
    const wanted = name.toLowerCase();
    // 1. Bring the matching row into the visible part of its scroller.
    await evaluate<void>(
      this.chrome,
      `
      var els = Array.prototype.slice.call(document.querySelectorAll('[role="menuitem"], button'));
      var hit = els.filter(function (n) {
        return (n.textContent || '').toLowerCase().indexOf(${JSON.stringify(wanted)}) >= 0;
      })[0];
      if (hit) hit.scrollIntoView({ block: 'center' });
      return true;
    `,
    );
    await sleep(360);
    // 2. Measure again now that the row is on screen.
    const point = await evaluate<Point | null>(
      this.chrome,
      `
      var els = Array.prototype.slice.call(document.querySelectorAll('[role="menuitem"], button'));
      var hit = els.filter(function (n) {
        var r = n.getBoundingClientRect();
        return (n.textContent || '').toLowerCase().indexOf(${JSON.stringify(wanted)}) >= 0 && r.width > 0 && r.height > 0;
      })[0];
      if (!hit) return null;
      var r = hit.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    `,
    );
    if (!point) {
      warnings.push(`no clickable row for "${name}"`);
      return false;
    }
    if (point.y < 10 || point.y > HEIGHT - 10) {
      warnings.push(`row for "${name}" is off screen at y=${Math.round(point.y)}`);
      return false;
    }
    this.cursor = await clickMouse(this.chrome, point, { from: this.cursor, afterMs: options.afterMs ?? 900 });
    return true;
  }

  /** Clicks an element by its accessible name, for header actions. */
  async clickAria(label: string, options: { afterMs?: number } = {}): Promise<boolean> {
    await installCursor(this.chrome);
    const point = await evaluate<Point | null>(
      this.chrome,
      `
      const nodes = Array.from(document.querySelectorAll('[aria-label]')).filter(
        (n) => (n.getAttribute('aria-label') || '') === ${JSON.stringify(label)} && n.getBoundingClientRect().width > 0
      );
      const el = nodes[0];
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    `,
    );
    if (!point) {
      warnings.push(`nothing with aria-label "${label}"`);
      return false;
    }
    this.cursor = await clickMouse(this.chrome, point, { from: this.cursor, afterMs: options.afterMs ?? 600 });
    return true;
  }

  /** Types into a selector, one character at a time, after clicking it. */
  async type(selector: string, text: string, options: { clearFirst?: boolean } = {}): Promise<boolean> {
    await installCursor(this.chrome);
    const point = await centreOf(this.chrome, selector);
    if (point) this.cursor = await clickMouse(this.chrome, point, { from: this.cursor, afterMs: 160 });
    const ok = await typeText(this.chrome, selector, text, options);
    if (!ok) warnings.push(`could not type into ${selector}`);
    await sleep(260);
    return ok;
  }

  async typeByPlaceholder(placeholder: string, text: string): Promise<boolean> {
    return this.type(`input[placeholder="${placeholder}"], textarea[placeholder="${placeholder}"]`, text);
  }

  /** Scrolls the main pane in view, so the movement is captured. */
  async scroll(deltaY: number): Promise<void> {
    await installCursor(this.chrome);
    await wheelScroll(this.chrome, WIDTH / 2, HEIGHT / 2 + 40, deltaY, 8);
    await sleep(320);
  }

  async enter(): Promise<void> {
    await pressKey(this.chrome, 'Enter', 'Enter', 13);
  }

  async escape(): Promise<void> {
    await pressKey(this.chrome, 'Escape', 'Escape', 27);
  }

  /** Records the caption, the action and the wall-clock span of one step. */  async step(title: string, caption: string, action: () => Promise<boolean>, expect?: string): Promise<void> {
    console.log(`  ${title}`);
    const startMs = this.now();
    await this.caption(caption);
    await sleep(560);
    let ok = false;
    try {
      ok = await action();
    } catch (err) {
      warnings.push(`${title}: ${(err as Error).message}`);
      console.warn(`  warning: ${title} threw: ${(err as Error).message}`);
    }
    if (expect) {
      const reached = await waitForText(this.chrome, expect);
      if (!reached) {
        warnings.push(`${title}: never showed "${expect}"`);
        console.warn(`  warning: ${title} never showed "${expect}"`);
        ok = false;
      }
    }
    await sleep(680);
    steps.push({ title, caption, startMs, endMs: this.now(), ok });
    await this.clearCaption();
  }
}

// ---------------------------------------------------------------------------
// Chapter cards and lower third
// ---------------------------------------------------------------------------

const CARD_STYLE = `
  margin:0;height:100vh;display:flex;flex-direction:column;justify-content:center;
  padding:0 96px;box-sizing:border-box;background:#161616;color:#fff;
  font-family:"IBM Plex Sans",system-ui,-apple-system,sans-serif;
`;

function titleCard(): string {
  return `<html><body style="${CARD_STYLE}">
    <div style="font-size:13px;letter-spacing:.18em;text-transform:uppercase;color:#4589ff">Royal Enfield service workshop</div>
    <h1 style="font-size:72px;line-height:1.05;margin:20px 0 0;font-weight:600;max-width:1240px">One motorcycle, one unbroken visit</h1>
    <p style="font-size:22px;line-height:1.5;color:#c6c6c6;margin:26px 0 0;max-width:1010px">
      A screen recording of the real application, from the gate to a closed job, with every action performed live.
    </p>
    <div style="margin-top:56px;height:3px;background:#0f62fe;width:220px"></div>
  </body></html>`;
}

function chapterCard(stepNo: string, total: string, title: string, line: string, tags: string[]): string {
  return `<html><body style="${CARD_STYLE}">
    <div style="font-size:13px;letter-spacing:.18em;text-transform:uppercase;color:#4589ff">Step ${stepNo} of ${total}</div>
    <h1 style="font-size:56px;line-height:1.08;margin:18px 0 0;font-weight:600;max-width:1180px">${title}</h1>
    <p style="font-size:21px;line-height:1.5;color:#c6c6c6;margin:22px 0 0;max-width:980px">${line}</p>
    <div style="margin-top:42px;display:flex;gap:12px;flex-wrap:wrap">
      ${tags.map((r) => `<span style="border:1px solid #393939;background:#262626;padding:7px 14px;font-size:13px;color:#e0e0e0">${r}</span>`).join('')}
    </div>
    <div style="margin-top:52px;height:3px;background:#0f62fe;width:180px"></div>
  </body></html>`;
}

function closingCard(jobCardNo: string, reg: string): string {
  return `<html><body style="${CARD_STYLE}">
    <div style="font-size:13px;letter-spacing:.18em;text-transform:uppercase;color:#42be65">Job closed</div>
    <h1 style="font-size:54px;line-height:1.1;margin:20px 0 0;font-weight:600;max-width:1180px">
      ${reg} travelled the whole workshop and every door kept its own record
    </h1>
    <p style="font-size:20px;line-height:1.5;color:#c6c6c6;margin:24px 0 0;max-width:1000px">
      Job card ${jobCardNo}. Each action in this video wrote an audit entry, and MSD stayed the system of record throughout.
    </p>
    <div style="margin-top:46px;height:3px;background:#0f62fe;width:220px"></div>
  </body></html>`;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

/** Rebuilds the demo dataset on disk before the server opens the database. */
function seedOnDisk(): void {
  console.log('Reseeding the demo dataset...');
  const result = spawnSync('npm', ['--workspace', 'server', 'run', 'reset'], { cwd: ROOT, stdio: 'inherit' });
  if (result.status !== 0) throw new Error('Could not reseed the demo dataset');
}

async function main(): Promise<void> {
  resetWorkDir();
  buildClient();
  let stopServer: (() => void) | null = null;
  const alreadyUp = await fetch(`${APP}/api/health`)
    .then((r) => r.ok)
    .catch(() => false);
  if (alreadyUp) {
    // A server started before the reseed would hold the old data, so the reseed
    // only happens against a database this run opens itself.
    console.warn('warning: an app is already running, so the data is not reseeded. Stop it to get a clean run.');
  } else {
    if (!MANAGE_SERVER) throw new Error(`The app is not running at ${APP}. Start it with "npm run dev" first.`);
    seedOnDisk();
    console.log('Starting the app...');
    stopServer = startServer();
  }
  await waitForApp();
  try {
    await record();
  } finally {
    stopServer?.();
  }
}

async function record(): Promise<void> {
  const users = await fetch(`${APP}/api/session/users`)
    .then((r) => r.json() as Promise<{ ok: boolean; data: DemoUser[] }>)
    .then((p) => p.data.map((u) => ({ ...u, centreName: (u as DemoUser).centreName ?? u.centreId })));

  // Record the centre with the most open work, so the floor has life in it.
  const openByCentre = new Map<string, number>();
  for (const user of users) {
    if (openByCentre.has(user.centreId)) continue;
    const jobs = await api<{ stage: string }[]>('/jobs', user.userId).catch(() => []);
    openByCentre.set(user.centreId, jobs.filter((j) => !['CLOSED', 'CANCELLED'].includes(j.stage)).length);
  }
  const centreId = Array.from(openByCentre.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
  const centreUsers = users.filter((u) => u.centreId === centreId);
  const centreName = centreUsers[0]?.centreName ?? '';
  const userFor = (role: string): DemoUser => {
    const found = centreUsers.find((u) => u.role === role);
    if (!found) throw new Error(`No demo user for ${role} at ${centreId}`);
    return found;
  };

  const security = userFor('SECURITY');
  const sc = userFor('SC');
  const washer = userFor('WASHING_SUPERVISOR');
  const floor = userFor('FLOOR_MANAGER');
  const parts = userFor('PARTS_MANAGER');
  const manager = userFor('WORKS_MANAGER');

  // The bike this video brings in. It does not exist in the seed, so every stage
  // in the recording is genuine work rather than pre-seeded state.
  const plate = `TN${String(new Date().getFullYear()).slice(-2)}VD${String(Math.floor(Math.random() * 9000) + 1000)}`;
  const vin = `ME3VD${Date.now().toString(36).toUpperCase().slice(-11)}`;

  const chrome = await launchChrome({ width: WIDTH, height: HEIGHT, scale: SCALE });
  await chrome.send('Page.enable');
  await chrome.send('Runtime.enable');
  await chrome.send('DOM.enable');
  await chrome.send('Emulation.setDeviceMetricsOverride', {
    width: WIDTH,
    height: HEIGHT,
    deviceScaleFactor: SCALE,
    mobile: false,
  });

  // Establish the session once, before recording. The login screen is a demo
  // convenience rather than part of the workshop flow; from here on every role
  // change happens through the app's own user menu, which is a visible action.
  await chrome.send('Page.navigate', { url: APP });
  await sleep(1200);
  await evaluate<void>(chrome, `
    localStorage.setItem('sw.userId', ${JSON.stringify(security.userId)});
    return true;
  `);
  await chrome.send('Page.navigate', { url: `${APP}/?role=SECURITY` });
  await sleep(2000);
  await waitFor(chrome, `document.querySelectorAll('nav a').length > 0`, 15_000);

  const driver = new Driver(chrome);

  /** Switches demo user through the header menu, the way a staff member would. */
  const openAs = async (user: DemoUser, screenLabel?: string): Promise<void> => {
    // A chapter card loads a data URL, so the app is reopened first. The session
    // survives in local storage, which is what makes the role switch a menu click.
    const onApp = await evaluate<boolean>(chrome, `return location.origin === ${JSON.stringify(new URL(APP).origin)};`);
    if (!onApp) {
      await chrome.send('Page.navigate', { url: APP });
      await waitFor(chrome, `document.querySelectorAll('nav a').length > 0`, 15_000);
      await sleep(420);
    }
    await installCursor(chrome);
    const current = await evaluate<string>(
      chrome,
      `return (document.querySelector('[aria-label="Switch demo user"]') || {}).textContent || '';`,
    );
    if (!current.includes(user.name.split(' ')[0]!)) {
      await driver.clickAria('Switch demo user', { afterMs: 700 });
      await waitFor(chrome, `document.querySelectorAll('[role="menuitem"]').length > 0`, 8_000);
      await driver.clickPerson(user.name, { afterMs: 1000 });
      await waitFor(chrome, `document.querySelectorAll('nav a').length > 0`, 12_000);
      await sleep(650);
    }
    await installCursor(chrome);
    if (screenLabel) {
      await driver.click(screenLabel);
      await sleep(850);
    }
  };

  const chapter = async (no: string, total: string, title: string, line: string, tags: string[]): Promise<void> => {
    await chrome.send('Page.navigate', {
      url: `data:text/html;charset=utf-8,${encodeURIComponent(chapterCard(no, total, title, line, tags))}`,
    });
    await sleep(2200);
  };

  const screencast = await startScreencast(chrome, {
    dir: FRAMES,
    maxWidth: Math.round(WIDTH * SCALE),
    maxHeight: Math.round(HEIGHT * SCALE),
    quality: 84,
  });
  driver.begin();

  // Hoisted so the finally block can report on the job this run created.
  let inwardJob: { id: string; jobCardNo: string; registrationNo: string } | undefined;

  try {
    await installCursor(chrome);

    // -------------------------------------------------------------------
    // Opening card
    // -------------------------------------------------------------------
    await chrome.send('Page.navigate', {
      url: `data:text/html;charset=utf-8,${encodeURIComponent(titleCard())}`,
    });
    await sleep(2600);

    // -------------------------------------------------------------------
    // 1. Gate
    // -------------------------------------------------------------------
    await chapter('1', '9', 'The motorcycle arrives', 'Security records the vehicle once. Nothing is written twice.', [
      'Duplicate paper and tablet entry',
      'Appointment not connected',
      'Free versus paid service',
    ]);
    await openAs(security, 'Gate & inward');

    await driver.step(
      '1. Gate: identify the vehicle',
      'Security types the registration. The lookup pulls the master record, not a blank form.',
      async () => {
        await driver.typeByPlaceholder('Registration number or VIN', plate);
        const looked = await driver.click('Look up');
        // The inward form appears inside a modal, so its fields are scrolled into
        // view before the job type is touched.
        await waitFor(chrome, `document.body.innerText.toLowerCase().includes('create inward')`, 6000);
        await driver.scroll(260);
        return looked;
      },
      'no matching vehicle',
    );

    // The inward form defaults to a scheduled service, which does not carry a
    // timed diagnosis. The job type is switched to Repair so the visit exercises
    // that part of the flow.
    await driver.step(
      '1. Gate: choose the job type',
      'A repair carries a timed diagnosis; a scheduled service does not.',
      async () => {
        const changed = await driver.selectOption('Job type', 'Repair');
        return changed;
      },
    );

    await driver.step(
      '1. Gate: create the inward',
      'One gate entry creates one MSD record and returns a job card number.',
      async () => {
        // The lookup opens the confirm form; creating the inward is the next click.
        await waitFor(chrome, `document.body.innerText.toLowerCase().includes('create inward')`);
        return driver.click('Create inward');
      },
      'inward created',
    );

    // Remember the job so later stages can assert on it.
    inwardJob = await api<{ id: string; jobCardNo: string; registrationNo: string }[]>(
      '/jobs',
      manager.userId,
    )
      .then((list) => list.find((j) => j.registrationNo === plate))
      .catch(() => undefined);
    if (!inwardJob) warnings.push('Could not find the inwarded job afterwards');

    // -------------------------------------------------------------------
    // 2. Reception
    // -------------------------------------------------------------------
    await chapter('2', '9', 'Reception and the promise', 'The advisor records the complaint, proves the condition, and commits a calculated time.', [
      'Duplicate customer entry',
      'Verbal handoffs',
      'Verbal promised time',
    ]);
    await openAs(sc, 'My jobs');
    await driver.step(
      '2. Reception: open the new job',
      'The job created at the gate is already in the advisor queue.',
      async () => {
        // The centre queue is ordered by recency, so this bike is near the top.
        return driver.clickJobByPlate(plate);
      },
      'voice of customer',
    );

    await driver.step(
      '2. Reception: capture the complaint',
      'The complaint is captured in the rider\'s own words against the job.',
      async () => {
        // If the queue did not surface this bike, open it from the centre queue.
        const opened = await driver.click('Capture VoC');
        if (opened) return true;
        await driver.click('Centre queue');
        await sleep(600);
        return driver.click('Capture VoC');
      },
      'complaint categories',
    );
    await driver.step(
      '2. Reception: save the voice of customer',
      'The advisor picks the complaint category and saves it.',
      async () => {
        await driver.click('Brakes');
        return driver.click('Save VoC');
      },
      'assisted',
    );

    await driver.step(
      '2. Reception: walkaround photos',
      'Four sides are photographed, so pre-existing damage is recorded rather than disputed later.',
      async () => {
        const opened = await driver.click('Capture four-side photos');
        if (!opened) return false;
        // Four dashed tiles, one per side. Each click fills the first empty tile,
        // so the same selector is used four times.
        for (let i = 0; i < 4; i += 1) await driver.clickNth('FRONT', 0, { afterMs: 160 });
        return true;
      },
    );
    await driver.step(
      '2. Reception: complete the walkaround',
      'All four photos attached; the walkaround becomes part of the job record.',
      async () => driver.click('Save walkaround'),
      'reception walkaround',
    );

    await driver.step(
      '2. Reception: read the calculated promise',
      'The delivery time is simulated from bays, skills, parts and queues, with its reasoning shown.',
      async () => {
        await driver.scroll(520);
        return true;
      },
      'promised delivery time',
    );
    await driver.step(
      '2. Reception: commit the promise',
      'Committing notifies the customer through MSD. A later recommendation never overwrites it.',
      async () => {
        const opened = await driver.click('Commit this time');
        if (!opened) return false;
        await waitFor(chrome, `document.body.innerText.includes('Commit the promised delivery time')`);
        return driver.click('Commit');
      },
      'committed',
    );

    await driver.step(
      '2. Reception: apply a mileage package',
      'The odometer raises the next service with its genuine parts, added in one click.',
      async () => {
        const applied = await driver.click('Add to job');
        return applied;
      },
    );

    await driver.step(
      '2. Reception: link the job card',
      'The job card is linked and the bike is routed to the floor.',
      async () => {
        await driver.scroll(320);
        const linked = await driver.click('Link job card');
        if (linked) return true;
        await driver.scroll(260);
        return driver.click('Link job card');
      },
      'waiting for assignment',
    );

    // -------------------------------------------------------------------
    // 3. Washing
    // -------------------------------------------------------------------
    await chapter('3', '9', 'Washing, with proof', 'A free bay outranks the wash queue, and every wash keeps a before and after photo.', [
      'No wash visibility',
      'Skip when a bay is free',
      'No before and after images',
    ]);
    await openAs(washer, 'Washing');
    await driver.step(
      '3. Wash: start the wash',
      'The supervisor starts the wash on the bike that just arrived.',
      async () => driver.click('Start wash'),
      'pre-wash started',
    );
    await driver.step(
      '3. Wash: capture evidence',
      'Before and after photos are both captured; the after photo is mandatory.',
      async () => driver.click('Before & after photos'),
      'capture wash photos',
    );
    await driver.step(
      '3. Wash: complete with photos',
      'Completion is refused without the after photo, so condition always has proof.',
      async () => {
        // Two dashed photo tiles: before, then after. Same label on both.
        await waitFor(chrome, `document.querySelectorAll('button').length > 3`);
        await driver.clickNth('Capture photo', 0, { afterMs: 320 });
        await driver.clickNth('Capture photo', 0, { afterMs: 320 });
        return driver.click('Complete wash');
      },
      'pre-wash complete',
    );

    // -------------------------------------------------------------------
    // 4. Floor allocation
    // -------------------------------------------------------------------
    await chapter('4', '9', 'The floor decides, by rule', 'Skills, shift, capacity, bay and the promise decide. Every decision states its reason.', [
      'No pending visibility',
      'Manual technician allotment',
      'Technician unavailable',
    ]);
    await openAs(floor, 'Floor & bays');
    await driver.step(
      '4. Floor: run the allocation sweep',
      'alloc-v1 ranks eligible technicians and assigns with a plain-language reason.',
      async () => {
        // A job still in the wash queue has nothing to allocate yet, so its wash
        // is completed first and the sweep then has real work to place.
        await driver.click('Washing');
        await sleep(700);
        const washed = await driver.click('Complete wash');
        if (washed) await sleep(900);
        await driver.click('Floor & bays');
        await sleep(700);
        return driver.click('Run allocation sweep');
      },
      'alloc-v1 evaluated',
    );

    // The engine may hand this bike to any eligible technician, so the assigned
    // person is read back and signed in as, rather than assuming one.
    const assignedTech = inwardJob
      ? await api<{ assignedTechnicianId: string | null }>(`/jobs/${inwardJob.id}`, manager.userId)
          .then((j) => j.assignedTechnicianId)
          .catch(() => null)
      : null;
    const techUser = users.find((u) => u.userId === assignedTech) ?? userFor('TECHNICIAN');
    console.log(`    allocated to ${techUser.name}`);    await driver.step(
      '4. Floor: read the exceptions',
      'Anything it cannot decide automatically is surfaced for a human.',
      async () => driver.click('Exceptions'),
      'exceptions',
    );
    await driver.step(
      '4. Floor: the draft pipeline',
      'Four buckets, one per role: inspection, services, parts and approval.',
      async () => driver.click('Stage drafts'),
      'inspection required',
    );

    // -------------------------------------------------------------------
    // 5. Technician
    // -------------------------------------------------------------------
    await chapter('5', '9', 'The technician works the job', 'The sheet is digital, the diagnosis is timed, and the fault is proven with a photo.', [
      'Paper inspection sheet',
      'No diagnosis accountability',
      'No proof of damage',
    ]);
    await openAs(techUser, 'My work');
    await driver.step(
      '5. Technician: open the assigned job',
      'The bike that just came off the wash queue is in the technician queue.',
      async () => {
        // Select this bike specifically: the technician may already hold older
        // work, and clicking the first tile would open the wrong job.
        return driver.clickJobByPlate(plate);
      },
    );

    await driver.step(
      '5. Technician: start the diagnosis clock',
      'Diagnosis is timed against a 30 minute benchmark, so the time spent is visible.',
      async () => {
        // The clock or the task list sits below the fold, so the pane is scrolled
        // before anything is clicked.
        await driver.scroll(420);
        const started = await driver.click('Start diagnosis');
        if (started) return true;
        const timer = await driver.click('Start timer');
        if (timer) return true;
        return false;
      },
      'in progress',
    );
    await driver.step(
      '5. Technician: record the diagnosis',
      'Stopping the clock records the actual minutes against the benchmark.',
      async () => {
        await sleep(2600);
        const recorded = await driver.click('Stop and record', { afterMs: 700 });
        if (recorded) return true;
        return driver.click('Complete task', { afterMs: 700 });
      },
      'completed',
    );
    await driver.step(
      '5. Technician: digital inspection',
      'A digital sheet replaces paper, with LMS references for each procedure.',
      async () => driver.click('Digital inspection'),
      'digital technical inspection',
    );
    await driver.step(
      '5. Technician: flag the fault with a photo',
      'Marking an item as needing attention captures the damage photo that the customer will see.',
      async () => {
        await driver.clickNth('OK', 0, { afterMs: 260 });
        return driver.click('Save');
      },
    );
    await driver.step(
      '5. Technician: request the part',
      'The request goes to the floor manager with the evidence attached.',
      async () => {
        await driver.scroll(400);
        const opened = await driver.click('Request parts');
        if (!opened) return false;
        const sent = await driver.click('Send request');
        if (sent) return true;
        await driver.scroll(280);
        return driver.click('Send request');
      },
      'request',
    );

    await driver.step(
      '5. Technician: complete the remaining tasks',
      'Finishing every task is what releases the bay and queues the bike for quality.',
      async () => {
        // Each completed task can reveal the next, and a blocked job must be
        // unblocked first, so the loop checks state between clicks.
        for (let i = 0; i < 8; i += 1) {
          const completed = await driver.click('Complete task', { afterMs: 700 });
          if (completed) continue;
          const started = await driver.click('Start timer', { afterMs: 700 });
          if (started) {
            await driver.click('Complete task', { afterMs: 700 });
            continue;
          }
          break;
        }
        return true;
      },
    );

    // -------------------------------------------------------------------
    // 6. Services and parts
    // -------------------------------------------------------------------
    await chapter('6', '9', 'Services and parts, priced then approved', 'Technician describes, floor manager prices, parts manager quotes SAP, the customer decides.', [
      'Rejected work forgotten',
      'No linked parts',
      'Approval by phone, no record',
    ]);
    await openAs(parts, 'Spare parts');
    await driver.step(
      '6. Parts: quote from SAP',
      'SAP supplies the price, stock, bin and ETA. Nothing is quoted from memory.',
      async () => {
        const quoted = await driver.click('Pull price & stock');
        if (quoted) return true;
        // The parts queue is shared, so open the draft pipeline to reach ours.
        await driver.click('Stage drafts');
        await sleep(700);
        return driver.click('Pull price and stock');
      },
    );
    await driver.step(
      '6. Parts: issue the part',
      'Issuing writes the SAP goods movement and the estimate line in one action.',
      async () => {
        await driver.click('Allocate & issue');
        await sleep(600);
        return driver.click('Issue part');
      },
      'issued',
    );

    await openAs(sc, 'My jobs');
    await driver.step(
      '6. Approval: the customer decides',
      'The customer sees the evidence and the price, and the decision is recorded per item.',
      async () => {
        await driver.click('Approvals', { afterMs: 900 });
        const approved = await driver.click('Record customer approval');
        if (approved) return true;
        // The bucket needs the quoted item for this job; fall back to the phone.
        return driver.click('Customer', {});
      },
    );

    // -------------------------------------------------------------------
    // 7. Quality
    // -------------------------------------------------------------------
    await chapter('7', '9', 'Quality control catches what people miss', 'A test ride is enforced where required and a missing health card is raised, not discovered late.', [
      'Test ride not mandatory',
      'Health card warning',
      'Verbal QC handoff',
    ]);
    const fqiUser = userFor('FQI_INSPECTOR');
    await openAs(fqiUser, 'Quality control');
    await driver.step(
      '7. Quality: open the inspection',
      'The bike arrives in the inspection queue when the last task closes.',
      async () => {
        const clicked = await driver.clickJobByPlate(plate);
        if (clicked) return true;
        return driver.clickJobTile(0);
      },
    );
    await driver.step(
      '7. Quality: start the inspection',
      'Starting the inspection opens a fresh checklist cycle for this job.',
      async () => {
        const started = await driver.click('Start inspection');
        if (started) return true;
        return true;
      },
      'checklist',
    );
    await driver.step(
      '7. Quality: pass the checklist',
      'Every item needs a result, and a failure needs a remark.',
      async () => {
        for (let i = 0; i < 12; i += 1) {
          await driver.scroll(220);
          await driver.clickNth('Pass', 0, { afterMs: 90 });
        }
        return true;
      },
      'checklist',
    );
    await driver.step(
      '7. Quality: record the test ride',
      'Where a test ride is required, the odometer readings are recorded before passing.',
      async () => {
        await driver.scroll(400);
        const opened = await driver.click('Record test ride');
        if (!opened) return false;
        await sleep(400);
        return driver.click('Save ride');
      },
      'odometer',
    );
    await driver.step(
      '7. Quality: pass the job',
      'Passing moves the bike to the wash bay and then delivery.',
      async () => {
        await driver.scroll(360);
        return driver.click('Pass inspection');
      },
      'passed',
    );

    // -------------------------------------------------------------------
    // 8. Payment and handover
    // -------------------------------------------------------------------
    await chapter('8', '9', 'Payment, closure and release', 'A verified payment updates the invoice, MSD confirms closure, and the gate pass is single use.', [
      'Invoice raised by hand',
      'Closure by memory',
      'No proof of release',
    ]);
    await openAs(sc, 'Payment & handover');
    await driver.step(
      '8. Delivery: raise the UPI request',
      'The amount comes from the MSD invoice, never from a person typing it.',
      async () => driver.click('Start UPI payment'),
      'awaiting gateway callback',
    );
    await driver.step(
      '8. Delivery: verified settlement',
      'A success only counts once the server verifies the callback and MSD confirms.',
      async () => clickGatewaySuccess(driver),
      'gate pass',
    );
    await driver.step(
      '8. Delivery: record the handover',
      'The bike leaves against a single-use pass and the job closes.',
      async () => driver.click('Record handover'),
      'job closed',
    );

    // -------------------------------------------------------------------
    // 9. Oversight
    // -------------------------------------------------------------------
    await chapter('9', '9', 'The manager sees the whole floor', 'One board shows every job, its blocker, its owner and its sync state. Reports turn it into facts.', [
      'No pending visibility',
      'Productivity not measured',
    ]);
    await openAs(manager, 'Live board');
    await driver.step(
      '9. Oversight: the live board',
      'Every open job by stage, with blockers and ownership, on one screen.',
      async () => {
        await driver.scroll(260);
        return true;
      },
      'in progress',
    );
    await driver.step(
      '9. Oversight: productivity',
      'Billed against available time, FRT efficiency, labour income and delayed jobs.',
      async () => driver.click('Reports', { afterMs: 900 }),
      'reports',
    );

    const jobCardNo = inwardJob?.jobCardNo ?? 'created in this run';
    await chrome.send('Page.navigate', {
      url: `data:text/html;charset=utf-8,${encodeURIComponent(closingCard(jobCardNo, plate))}`,
    });
    await sleep(3200);
  } finally {
    const recordedMs = screencast.durationMs;
    const captured = screencast.frames.map((f) => ({ file: f.file, atMs: f.atMs }));
    await screencast.stop();
    try {
      await finalise(recordedMs, plate, inwardJob?.jobCardNo ?? null, captured);
    } finally {
      chrome.kill();
    }
  }
}

/** The gateway dialog has a "Succeed" button; click it through the input pipeline. */
async function clickGatewaySuccess(driver: Driver): Promise<boolean> {
  const clicked = await driver.click('Succeed', { afterMs: 900 });
  if (clicked) return true;
  return driver.click('Simulate gateway success', { afterMs: 900 });
}

// ---------------------------------------------------------------------------
// Encode and report
// ---------------------------------------------------------------------------

function encodeAndReport(durationMs: number, frames: { file: string; atMs: number }[]): void {
  if (frames.length < 30) {
    throw new Error(`Only ${frames.length} frames were captured, which means the screencast stalled`);
  }
  const seconds = Math.max(1, durationMs / 1000);
  console.log(`Captured ${frames.length} frames over ${seconds.toFixed(1)}s`);

  // Chrome only emits a frame when the page repaints, so idle stretches produce
  // no frames at all. Each frame therefore keeps the real gap until the next one,
  // which reproduces the true rhythm of the session instead of a constant rate.
  const sorted = [...frames].sort((a, b) => a.atMs - b.atMs);
  const lines: string[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const current = sorted[i]!;
    const next = sorted[i + 1];
    const gapMs = next ? next.atMs - current.atMs : 120;
    const duration = Math.min(4, Math.max(0.02, gapMs / 1000));
    lines.push(`file '${current.file.replace(/'/g, "'\\''")}'`);
    lines.push(`duration ${duration.toFixed(3)}`);
  }
  // The concat demuxer needs the final entry repeated to honour its duration.
  lines.push(`file '${sorted[sorted.length - 1]!.file.replace(/'/g, "'\\''")}'`);
  const listPath = join(WORK, 'frames.txt');
  writeFileSync(listPath, `${lines.join('\n')}\n`, 'utf8');

  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    listPath,
    '-vf',
    'scale=1920:1080:flags=lanczos,fps=30,format=yuv420p',
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    '20',
    '-movflags',
    '+faststart',
    OUT,
  ];
  const result = spawnSync('ffmpeg', args, { stdio: 'inherit' });
  if (result.status !== 0) throw new Error('ffmpeg failed to encode the video');
  const encoded = spawnSync('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=nw=1:nk=1',
    OUT,
  ]);
  console.log(`Wrote ${OUT} (${String(encoded.stdout).trim()}s)`);
}

async function finalise(
  durationMs: number,
  plate: string,
  jobCardNo: string | null,
  captured: { file: string; atMs: number }[],
): Promise<void> {
  console.log(`Recording finished after ${(durationMs / 1000).toFixed(1)}s`);
  encodeAndReport(durationMs, captured);
  const report = { plate, jobCardNo, steps, warnings, frames: captured.length };
  writeFileSync(join(WORK, 'run-report.json'), JSON.stringify(report, null, 2), 'utf8');
  if (warnings.length > 0) {
    console.warn(`${warnings.length} warning(s):`);
    for (const w of warnings) console.warn(`  - ${w}`);
  }
  const failed = steps.filter((s) => !s.ok);
  if (failed.length > 0) {
    console.warn(`${failed.length} step(s) did not reach their expected state:`);
    for (const s of failed) console.warn(`  - ${s.title}`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
