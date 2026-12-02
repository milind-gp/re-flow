/**
 * Minimal Chrome DevTools Protocol client over Node's built-in WebSocket.
 *
 * No third-party browser automation is installed, and the sandbox has no package
 * registry access, so this drives the Google Chrome build already on the machine.
 *
 * It does three things the walkthrough needs:
 *   - launches headless Chrome and talks CDP over a WebSocket,
 *   - streams a real screencast (Page.startScreencast) instead of taking stills,
 *   - dispatches genuine mouse and keyboard input so every click and keystroke
 *     appears on camera, with an injected cursor and click ripple because a
 *     headless browser draws no pointer of its own.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME_PATHS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];

type EventHandler = (params: Record<string, unknown>) => void;

export interface ChromeSession {
  send: <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>;
  on: (event: string, handler: EventHandler) => void;
  off: (event: string, handler: EventHandler) => void;
  close: () => void;
  kill: () => void;
}

interface Pending {
  resolve: (value: never) => void;
  reject: (err: Error) => void;
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function chromeBinary(): string {
  const found = CHROME_PATHS.find((p) => existsSync(p));
  if (!found) throw new Error('Google Chrome was not found. Install Chrome or Chromium to record the explainer.');
  return found;
}

/** Launches a headless Chrome and connects to its page target. */
export async function launchChrome(options: {
  width: number;
  height: number;
  scale?: number;
  port?: number;
}): Promise<ChromeSession> {
  const port = options.port ?? 9222 + Math.floor(Math.random() * 400);
  const profile = mkdtempSync(join(tmpdir(), 'sw-explainer-'));
  const child: ChildProcess = spawn(
    chromeBinary(),
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      `--window-size=${options.width},${options.height}`,
      `--force-device-scale-factor=${options.scale ?? 1}`,
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--disable-gpu',
      'about:blank',
    ],
    { stdio: 'ignore', detached: false },
  );

  const wsUrl = await waitForDevtools(port, 25_000);
  const socket = new WebSocket(wsUrl);
  const pending = new Map<number, Pending>();
  const handlers = new Map<string, Set<EventHandler>>();
  let nextId = 1;

  await new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => resolve());
    socket.addEventListener('error', () => reject(new Error('Could not connect to Chrome DevTools')));
  });

  socket.addEventListener('message', (event) => {
    const payload = JSON.parse(String(event.data)) as {
      id?: number;
      method?: string;
      params?: Record<string, unknown>;
      result?: unknown;
      error?: { message: string };
    };
    // Events carry a method and no id; responses carry an id.
    if (payload.method && payload.id === undefined) {
      const set = handlers.get(payload.method);
      if (set) for (const handler of set) handler(payload.params ?? {});
      return;
    }
    if (payload.id === undefined) return;
    const entry = pending.get(payload.id);
    if (!entry) return;
    pending.delete(payload.id);
    if (payload.error) entry.reject(new Error(payload.error.message));
    else entry.resolve(payload.result as never);
  });

  const send = <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
    const id = nextId;
    nextId += 1;
    return new Promise<T>((resolve, reject) => {
      pending.set(id, { resolve: resolve as Pending['resolve'], reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  };

  const on = (event: string, handler: EventHandler): void => {
    const set = handlers.get(event) ?? new Set<EventHandler>();
    set.add(handler);
    handlers.set(event, set);
  };

  const off = (event: string, handler: EventHandler): void => {
    handlers.get(event)?.delete(handler);
  };

  const kill = (): void => {
    try {
      socket.close();
    } catch {
      /* already closed */
    }
    child.kill('SIGKILL');
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      /* profile already gone */
    }
  };

  return { send, on, off, close: () => socket.close(), kill };
}

async function waitForDevtools(port: number, timeoutMs: number): Promise<string> {
  const started = Date.now();
  let lastError = 'timeout';
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = (await res.json()) as { type: string; webSocketDebuggerUrl: string }[];
      const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch (err) {
      lastError = (err as Error).message;
    }
    await sleep(150);
  }
  throw new Error(`Chrome DevTools did not start on port ${port}: ${lastError}`);
}

/** Evaluates an expression in the page and returns its JSON value. */
export async function evaluate<T>(chrome: ChromeSession, expression: string): Promise<T> {
  const result = await chrome.send<{
    result: { value?: unknown; description?: string };
    exceptionDetails?: { text: string; exception?: { description: string } };
  }>('Runtime.evaluate', {
    expression: `(() => { ${expression} })()`,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails) {
    throw new Error(
      result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'Page evaluation failed',
    );
  }
  return result.result.value as T;
}

// ---------------------------------------------------------------------------
// Screencast capture
// ---------------------------------------------------------------------------

export interface CapturedFrame {
  /** 1-based sequence, in arrival order. */
  index: number;
  /** Wall-clock arrival time in milliseconds since the recording started. */
  atMs: number;
  /** Chrome's own frame timestamp, used to space frames honestly. */
  pageTimestamp: number;
  file: string;
}

export interface Screencast {
  frames: CapturedFrame[];
  /** Wall-clock duration of the recording in milliseconds. */
  durationMs: number;
  stop: () => Promise<void>;
}

/**
 * Streams frames with Page.startScreencast. Each frame must be acknowledged or
 * Chrome stops sending, so the ack goes back immediately after the frame lands
 * on disk.
 */
export async function startScreencast(
  chrome: ChromeSession,
  options: { dir: string; maxWidth: number; maxHeight: number; quality?: number },
): Promise<Screencast> {
  const frames: CapturedFrame[] = [];
  const startedAt = Date.now();
  let index = 0;
  let stopped = false;
  // Frames arrive asynchronously; the write is queued so ordering is preserved.
  let writeChain: Promise<void> = Promise.resolve();

  const handler: EventHandler = (params) => {
    if (stopped) return;
    const data = String(params.data ?? '');
    const metadata = (params.metadata ?? {}) as { timestamp?: number };
    const sessionId = Number(params.sessionId ?? 0);
    index += 1;
    const current = index;
    writeChain = writeChain.then(async () => {
      const file = join(options.dir, `f${String(current).padStart(5, '0')}.jpg`);
      writeFileSync(file, Buffer.from(data, 'base64'));
      frames.push({
        index: current,
        atMs: Date.now() - startedAt,
        pageTimestamp: Number(metadata.timestamp ?? 0),
        file,
      });
    });
    void chrome.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined);
  };

  chrome.on('Page.screencastFrame', handler);
  await chrome.send('Page.startScreencast', {
    format: 'jpeg',
    quality: options.quality ?? 82,
    maxWidth: options.maxWidth,
    maxHeight: options.maxHeight,
    everyNthFrame: 1,
  });

  const stop = async (): Promise<void> => {
    if (stopped) return;
    await chrome.send('Page.stopScreencast').catch(() => undefined);
    stopped = true;
    chrome.off('Page.screencastFrame', handler);
    await writeChain;
  };

  return {
    frames,
    get durationMs(): number {
      return Date.now() - startedAt;
    },
    stop,
  };
}

// ---------------------------------------------------------------------------
// Visible input
// ---------------------------------------------------------------------------

/** Injects the cursor dot and ripple layer once per page. */
export async function installCursor(chrome: ChromeSession): Promise<void> {
  await evaluate<void>(
    chrome,
    `
    if (document.getElementById('explainer-cursor')) return true;
    const dot = document.createElement('div');
    dot.id = 'explainer-cursor';
    dot.style.cssText = [
      'position:fixed','left:0','top:0','width:22px','height:22px','margin:-11px 0 0 -11px',
      'border-radius:50%','background:rgba(15,98,254,0.28)','border:2.5px solid #0f62fe',
      'box-shadow:0 0 0 3px rgba(15,98,254,0.16)','pointer-events:none','z-index:2147483646',
      'transition:transform 60ms linear, opacity 120ms linear','opacity:0'
    ].join(';');
    const ripple = document.createElement('div');
    ripple.id = 'explainer-ripple';
    ripple.style.cssText = [
      'position:fixed','left:0','top:0','width:22px','height:22px','margin:-11px 0 0 -11px',
      'border-radius:50%','border:3px solid #0f62fe','pointer-events:none','z-index:2147483645',
      'opacity:0','transform:scale(1)'
    ].join(';');
    const caption = document.createElement('div');
    caption.id = 'explainer-caption';
    caption.style.cssText = [
      'position:fixed','left:50%','bottom:96px','transform:translateX(-50%)',
      'max-width:76%','background:rgba(22,22,22,0.92)','color:#fff',
      'font-family:"IBM Plex Sans",system-ui,sans-serif','font-size:21px','line-height:1.4',
      'padding:14px 26px','border-left:4px solid #0f62fe','box-shadow:0 6px 28px rgba(0,0,0,0.35)',
      'pointer-events:none','z-index:2147483647','opacity:0','transition:opacity 180ms ease'
    ].join(';');
    document.documentElement.appendChild(dot);
    document.documentElement.appendChild(ripple);
    document.documentElement.appendChild(caption);
    return true;
  `,
  );
}

async function placeCursor(chrome: ChromeSession, x: number, y: number): Promise<void> {
  await evaluate<void>(
    chrome,
    `
    const dot = document.getElementById('explainer-cursor');
    if (!dot) return false;
    dot.style.opacity = '1';
    dot.style.left = ${Math.round(x)} + 'px';
    dot.style.top = ${Math.round(y)} + 'px';
    return true;
  `,
  );
}

async function rippleAt(chrome: ChromeSession, x: number, y: number): Promise<void> {
  await evaluate<void>(
    chrome,
    `
    const ripple = document.getElementById('explainer-ripple');
    if (!ripple) return false;
    ripple.style.transition = 'none';
    ripple.style.left = ${Math.round(x)} + 'px';
    ripple.style.top = ${Math.round(y)} + 'px';
    ripple.style.opacity = '0.9';
    ripple.style.transform = 'scale(0.7)';
    // Force a reflow so the next transition actually animates.
    void ripple.offsetWidth;
    ripple.style.transition = 'transform 420ms ease-out, opacity 420ms ease-out';
    ripple.style.transform = 'scale(2.6)';
    ripple.style.opacity = '0';
    return true;
  `,
  );
}

/** Scrolls an element into view smoothly, so pane movement is visible. */
export async function revealElement(chrome: ChromeSession, selector: string): Promise<void> {
  await evaluate<void>(
    chrome,
    `
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return true;
  `,
  );
  await sleep(320);
}

export interface Point {
  x: number;
  y: number;
}

/** Resolves the centre of the first visible element matching a selector. */
export async function centreOf(chrome: ChromeSession, selector: string): Promise<Point | null> {
  return evaluate<Point | null>(
    chrome,
    `
    const nodes = Array.from(document.querySelectorAll(${JSON.stringify(selector)}));
    const el = nodes.find((n) => {
      const r = n.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  `,
  );
}

/** Resolves the centre of the first button or link whose text matches. */
export async function centreOfText(chrome: ChromeSession, text: string, tag = 'button,a,label'): Promise<Point | null> {
  return evaluate<Point | null>(
    chrome,
    `
    const wanted = ${JSON.stringify(text)}.toLowerCase();
    const nodes = Array.from(document.querySelectorAll(${JSON.stringify(tag)}));
    const match =
      nodes.find((n) => (n.textContent || '').trim().toLowerCase() === wanted && n.getBoundingClientRect().width > 0) ||
      nodes.find((n) => (n.textContent || '').trim().toLowerCase().startsWith(wanted) && n.getBoundingClientRect().width > 0);
    if (!match) return null;
    const r = match.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  `,
  );
}

/** True when the element is inside the viewport, so a click will land. */
export async function isOnScreen(chrome: ChromeSession, point: Point): Promise<boolean> {
  return evaluate<boolean>(
    chrome,
    `return ${Math.round(point.y)} > 40 && ${Math.round(point.y)} < window.innerHeight - 20 && ${Math.round(point.x)} > 4 && ${Math.round(point.x)} < window.innerWidth - 4;`,
  );
}

/** Glides the pointer to a point in several steps, so travel is visible. */
export async function glideTo(chrome: ChromeSession, from: Point, to: Point, steps = 8): Promise<Point> {
  let last = from;
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const x = from.x + (to.x - from.x) * t;
    const y = from.y + (to.y - from.y) * t;
    await placeCursor(chrome, x, y);
    await chrome.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
    await sleep(18);
    last = { x, y };
  }
  return last;
}

export interface ClickOptions {
  /** Glide from here first; pass the previous cursor position to look natural. */
  from?: Point;
  /** Pause after the press so the ripple is visible before the result paints. */
  afterMs?: number;
}

/** A genuine pointer press via Input.dispatchMouseEvent, with a visible ripple. */
export async function clickMouse(
  chrome: ChromeSession,
  to: Point,
  options: ClickOptions = {},
): Promise<Point> {
  const from = options.from ?? { x: to.x, y: to.y };
  const landed = await glideTo(chrome, from, to);
  await chrome.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: landed.x,
    y: landed.y,
    button: 'none',
  });
  await chrome.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: landed.x,
    y: landed.y,
    button: 'left',
    clickCount: 1,
    buttons: 1,
  });
  await rippleAt(chrome, landed.x, landed.y);
  await sleep(45);
  await chrome.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: landed.x,
    y: landed.y,
    button: 'left',
    clickCount: 1,
    buttons: 0,
  });
  await sleep(options.afterMs ?? 420);
  return landed;
}

/** Types text one character at a time through Input.insertText. */
export async function typeText(
  chrome: ChromeSession,
  selector: string,
  text: string,
  options: { clearFirst?: boolean; perCharMs?: number } = {},
): Promise<boolean> {
  const focused = await evaluate<boolean>(
    chrome,
    `
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      el.focus();
      if (${options.clearFirst === false ? 'false' : 'true'}) {
        // Clearing counts as visible work for the viewer, so the field is not
        // replaced by a single jump.
        el.select();
      }
    } else {
      el.focus();
    }
    return true;
  `,
  );
  if (!focused) return false;
  if (options.clearFirst !== false) {
    // Select then delete through the keyboard, so the clear is on camera.
    await chrome.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Backspace',
      code: 'Backspace',
      windowsVirtualKeyCode: 8,
      nativeVirtualKeyCode: 8,
    });
    await chrome.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Backspace',
      code: 'Backspace',
      windowsVirtualKeyCode: 8,
      nativeVirtualKeyCode: 8,
    });
    await sleep(120);
  }
  const perChar = options.perCharMs ?? 55;
  for (const char of text) {
    await chrome.send('Input.insertText', { text: char });
    await sleep(perChar);
  }
  return true;
}

/** Presses a named key through the input pipeline (Enter, Tab, Escape). */
export async function pressKey(chrome: ChromeSession, key: string, code: string, virtualKeyCode: number): Promise<void> {
  await chrome.send('Input.dispatchKeyEvent', {
    type: 'rawKeyDown',
    key,
    code,
    windowsVirtualKeyCode: virtualKeyCode,
    nativeVirtualKeyCode: virtualKeyCode,
  });
  await chrome.send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key,
    code,
    windowsVirtualKeyCode: virtualKeyCode,
    nativeVirtualKeyCode: virtualKeyCode,
  });
  await sleep(120);
}

/** Wheel-scrolls so pane movement is captured rather than jumping. */
export async function wheelScroll(chrome: ChromeSession, x: number, y: number, deltaY: number, steps = 6): Promise<void> {
  const each = Math.round(deltaY / steps);
  for (let i = 0; i < steps; i += 1) {
    await chrome.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x,
      y,
      deltaX: 0,
      deltaY: each,
      button: 'none',
    });
    await sleep(55);
  }
}

/** Sets the caption line drawn over the page during capture. */
export async function setCaption(chrome: ChromeSession, text: string): Promise<void> {
  // Navigation wipes injected nodes, so the overlay is recreated on demand.
  await installCursor(chrome);
  await evaluate<void>(
    chrome,
    `
    const el = document.getElementById('explainer-caption');
    if (!el) return false;
    if (!${JSON.stringify(text)}) {
      el.style.opacity = '0';
      return true;
    }
    el.textContent = ${JSON.stringify(text)};
    el.style.opacity = '1';
    return true;
  `,
  );
}

/** Captures the visible viewport as PNG bytes (used for offline checks only). */
export async function screenshot(chrome: ChromeSession): Promise<Buffer> {
  const result = await chrome.send<{ data: string }>('Page.captureScreenshot', { format: 'png', fromSurface: true });
  return Buffer.from(result.data, 'base64');
}

/** Writes a PNG or an existing image; used for chapter cards. */
export function readPng(path: string): Buffer {
  return readFileSync(path);
}
