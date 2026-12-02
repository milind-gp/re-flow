/**
 * Verifies the role-switching path used by the recorder: establish a session,
 * then change user through the header menu.
 */
import { evaluate, launchChrome, sleep } from './cdp.ts';

const APP = process.env.EXPLAINER_URL ?? 'http://localhost:4000';

async function main(): Promise<void> {
  const users = await fetch(`${APP}/api/session/users`)
    .then((r) => r.json() as Promise<{ data: { userId: string; name: string; role: string; centreId: string }[] }>)
    .then((p) => p.data);
  const security = users.find((u) => u.role === 'SECURITY')!;
  const sc = users.find((u) => u.role === 'SC' && u.centreId === security.centreId)!;
  console.log('target SC:', sc.name, sc.centreId);

  const chrome = await launchChrome({ width: 1600, height: 900, scale: 1 });
  await chrome.send('Page.enable');
  await chrome.send('Runtime.enable');
  await chrome.send('Page.navigate', { url: APP });
  await sleep(1400);
  await evaluate<void>(chrome, `localStorage.setItem('sw.userId', ${JSON.stringify(security.userId)}); return true;`);
  await chrome.send('Page.navigate', { url: APP });
  await sleep(2600);

  const nav = await evaluate<string[]>(chrome, `return Array.from(document.querySelectorAll('nav a')).map(a => (a.textContent||'').trim());`);
  const header = await evaluate<string>(chrome, `return (document.querySelector('[aria-label="Switch demo user"]')||{}).textContent||'';`);
  console.log('nav:', JSON.stringify(nav));
  console.log('header user chip:', JSON.stringify(header));

  // Open the menu via a real pointer click.
  const menuBtn = await evaluate<{ x: number; y: number } | null>(
    chrome,
    `const el = document.querySelector('[aria-label="Switch demo user"]'); if (!el) return null;
     const r = el.getBoundingClientRect(); return { x: r.left + r.width/2, y: r.top + r.height/2 };`,
  );
  console.log('menu button at:', menuBtn);
  if (menuBtn) {
    await chrome.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: menuBtn.x, y: menuBtn.y, button: 'left', clickCount: 1, buttons: 1 });
    await chrome.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: menuBtn.x, y: menuBtn.y, button: 'left', clickCount: 1, buttons: 0 });
  }
  await sleep(900);
  const items = await evaluate<string[]>(chrome, `return Array.from(document.querySelectorAll('[role="menuitem"]')).map(n => (n.textContent||'').trim());`);
  console.log('menu items:', items.length, JSON.stringify(items.slice(0, 4)));

  const scPoint = await evaluate<{ x: number; y: number } | null>(
    chrome,
    `const name = ${JSON.stringify(sc.name)}.toLowerCase();
     const el = Array.from(document.querySelectorAll('[role="menuitem"]')).find(n => (n.textContent||'').toLowerCase().includes(name));
     if (!el) return null;
     const r = el.getBoundingClientRect(); return { x: r.left + r.width/2, y: r.top + r.height/2 };`,
  );
  const switched = Boolean(scPoint);
  if (scPoint) {
    await chrome.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: scPoint.x, y: scPoint.y, button: 'none' });
    await chrome.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: scPoint.x, y: scPoint.y, button: 'left', clickCount: 1, buttons: 1 });
    await chrome.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: scPoint.x, y: scPoint.y, button: 'left', clickCount: 1, buttons: 0 });
  }
  console.log('clicked SC:', switched);
  await sleep(3000);
  const after = await evaluate<string>(chrome, `return (document.querySelector('[aria-label="Switch demo user"]')||{}).textContent||'';`);
  const navAfter = await evaluate<string[]>(chrome, `return Array.from(document.querySelectorAll('nav a')).map(a => (a.textContent||'').trim());`);
  console.log('after switch header:', JSON.stringify(after));
  console.log('after switch nav:', JSON.stringify(navAfter));

  chrome.kill();
  if (!navAfter.includes('My jobs')) throw new Error('Role switch did not take effect');
  console.log('Role switching works.');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
