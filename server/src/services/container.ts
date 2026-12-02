/**
 * Service container: constructs adapters once per database connection so that
 * routes and services share the same simulated enterprise state.
 */
import type { DatabaseSync } from 'node:sqlite';
import { MsdAdapter } from '../adapters/msd-adapter.ts';
import { SapAdapter } from '../adapters/sap-adapter.ts';
import { PaymentAdapter } from '../adapters/payment-adapter.ts';
import { getDb } from '../db/index.ts';

export interface Services {
  db: DatabaseSync;
  msd: MsdAdapter;
  sap: SapAdapter;
  payments: PaymentAdapter;
}

let cached: { key: DatabaseSync; services: Services } | null = null;

export function services(): Services {
  const db = getDb();
  if (cached && cached.key === db) return cached.services;
  const built: Services = {
    db,
    msd: new MsdAdapter(db),
    sap: new SapAdapter(db),
    payments: new PaymentAdapter(db),
  };
  cached = { key: db, services: built };
  return built;
}

export function resetServices(): void {
  cached = null;
}
