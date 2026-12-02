/** Smart Workshop API server. */
import express from 'express';
import { existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDb } from './db/index.ts';
import { loadClockOffset } from './domain/clock.ts';
import { seedDatabase } from './db/seed.ts';
import { startOutboxWorker } from './engines/outbox-worker.ts';
import { api } from './http/routes.ts';
import { attachSession, isDemoMode, listDemoUsers } from './http/auth.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 4000);

const db = getDb();

// Seed only a brand-new database. An empty job list is intentional: centres,
// bays, and staff stay, and demo customers and job cards are not refilled
// just because the floor was cleared.
const centreCount = (db.prepare('SELECT COUNT(*) AS c FROM centres').get() as { c: number }).c;
if (centreCount === 0) {
  console.log('No data found — seeding demo workshop...');
  seedDatabase(db);
}
loadClockOffset();

const app = express();
app.use(express.json({ limit: '12mb' }));
app.use(attachSession);

app.get('/api/session/users', (_req, res) => {
  if (!isDemoMode()) {
    res.status(404).json({ ok: false, error: { code: 'DISABLED', message: 'Demo login is disabled' } });
    return;
  }
  res.json({ ok: true, data: listDemoUsers() });
});

app.use('/api', api);

// Serve the built client when present (production preview).
const clientDist = resolve(HERE, '../../client/dist');
if (existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) {
      next();
      return;
    }
    res.sendFile(join(clientDist, 'index.html'));
  });
}

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err);
  res.status(500).json({ ok: false, error: { code: 'SERVER_ERROR', message: err.message } });
});

startOutboxWorker(getDb, 2500);

app.listen(PORT, () => {
  console.log(`Smart Workshop API listening on http://localhost:${PORT}`);
  console.log(`Demo login: ${isDemoMode() ? 'enabled' : 'DISABLED'}`);
});
