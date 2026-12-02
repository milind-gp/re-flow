/** CLI entry: `npm run seed` or `npm run reset`. */
import { openDb } from './index.ts';
import { resetDatabase, seedDatabase } from './seed.ts';

const reset = process.argv.includes('--reset');
const db = openDb();
if (reset) {
  console.log('Clearing existing data...');
  resetDatabase(db);
}
console.log('Seeding Smart Workshop demo data...');
seedDatabase(db);
const counts = {
  centres: db.prepare('SELECT COUNT(*) AS c FROM centres').get() as { c: number },
  users: db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number },
  jobs: db.prepare('SELECT COUNT(*) AS c FROM jobs').get() as { c: number },
  parts: db.prepare('SELECT COUNT(*) AS c FROM sap_parts').get() as { c: number },
  appointments: db.prepare('SELECT COUNT(*) AS c FROM appointments').get() as { c: number },
  history: db.prepare('SELECT COUNT(*) AS c FROM labour_history').get() as { c: number },
};
console.log('Seeded:', counts);
