/**
 * Debug probe for the recording boot sequence.
 *
 *   node --experimental-strip-types scripts/probe-boot.ts
 *
 * Prints what the page actually shows at each stage of opening a role, so a
 * selector that never matches can be diagnosed without a full three-minute run.
 */
import { evaluate, launchChrome, sleep } from './cdp.ts';

const APP = process.env.EXPLAINER_URL ?? 'http://localhost:4000';

async function main(): Promise<void> {
  const health = await fetch(`${APP}/api/health`).then((r) => r.ok).catch(() => false);
  if (!health) throw new Error(`No app at ${APP}`);

  const users = await fetch(`${APP}/api/session/users`)
    .then((r) => r.json() as Promise<{ data: { userId: string; name: string; role: string; centreId: string }[] }>)
    .then((p) => p.data);
  const security = users.find((u) => u.role === 'SECURITY');
  console.log('security user:', security?.name, security?.centreId);

  const chrome = await launchChrome({ width: 1600, height: 900, scale: 1 });
  await chrome.send('Page.enable');
  await chrome.send('Runtime.enable');
  await chrome.send('Page.navigate', { url: APP });
  await sleep(2500);
  const first = await evaluate<{ text: string; navCount: number; buttons: number }>(
    chrome,
    `return {
      text: document.body.innerText.slice(0, 400),
      navCount: document.querySelectorAll('nav a').length,
      buttons: document.querySelectorAll('button').length,
    };`,
  );
  console.log('--- after navigate ---');
  console.log(JSON.stringify(first, null, 2));

  // Is there a stored session already?
  const stored = await evaluate<string | null>(chrome, `return localStorage.getItem('sw.userId');`);
  console.log('stored userId:', stored);

  // Click the security user if the login screen is up.
  const clicked = await evaluate<boolean>(
    chrome,
    `
    const target = ${JSON.stringify(security?.name ?? '')};
    const btns = Array.from(document.querySelectorAll('button'));
    const match = btns.find((b) => (b.textContent || '').includes(target));
    if (!match) return false;
    match.click();
    return true;
  `,
  );
  console.log('clicked login tile:', clicked);
  await sleep(2500);
  const after = await evaluate<{ text: string; navLinks: string[] }>(
    chrome,
    `return {
      text: document.body.innerText.slice(0, 400),
      navLinks: Array.from(document.querySelectorAll('nav a')).map((a) => (a.textContent || '').trim()),
    };`,
  );
  console.log('--- after login ---');
  console.log(JSON.stringify(after, null, 2));

  chrome.kill();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
