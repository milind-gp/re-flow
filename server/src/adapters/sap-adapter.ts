/**
 * SAP MM/WM inventory adapter (AUDIT_ADDENDUM §2.3, AUD-5).
 * Handles stock, bin locations, goods issue/return and min-stock auto-PO.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { SapGoodsMovement, SapPart, SapPurchaseOrder } from '@workshop/shared';
import { all, jsonParse, one, run } from '../db/index.ts';
import { newId, pad } from '../db/ids.ts';
import { nowIso } from '../domain/clock.ts';

export interface SapResult {
  status: 'confirmed' | 'retryable_error' | 'rejected';
  detail?: string;
  documentNo?: string;
  autoPoRaised?: boolean;
}

function mapPart(r: Record<string, any>): SapPart {
  return {
    partNumber: String(r.part_number),
    description: String(r.description),
    compatibility: jsonParse<string[]>(r.compatibility, []),
    unitPricePaise: Number(r.unit_price_paise),
    stockQty: Number(r.stock_qty),
    reservedQty: Number(r.reserved_qty),
    minStockLevel: Number(r.min_stock_level),
    reorderQty: Number(r.reorder_qty),
    zoneCode: String(r.zone_code),
    rackCode: String(r.rack_code),
    binCode: String(r.bin_code),
    supplier: String(r.supplier),
  };
}

export class SapAdapter {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  getPart(partNumber: string): SapPart | null {
    const row = one(this.db, 'SELECT * FROM sap_parts WHERE part_number = ?', [partNumber]);
    return row ? mapPart(row) : null;
  }  listParts(): SapPart[] {
    return all(this.db, 'SELECT * FROM sap_parts ORDER BY part_number', []).map(mapPart);
  }

  searchParts(query: string, limit = 20): SapPart[] {
    const q = `%${query.toLowerCase()}%`;
    return all(
      this.db,
      'SELECT * FROM sap_parts WHERE lower(part_number) LIKE ? OR lower(description) LIKE ? ORDER BY part_number LIMIT ?',
      [q, q, limit],
    ).map(mapPart);
  }

  binLabel(partNumber: string): string {
    const p = this.getPart(partNumber);
    return p ? `${p.zoneCode}/${p.rackCode}/${p.binCode}` : '—';
  }

  listMovements(limit = 100, partNumber?: string): SapGoodsMovement[] {
    const rows = partNumber
      ? all(this.db, 'SELECT * FROM sap_goods_movements WHERE part_number = ? ORDER BY at DESC LIMIT ?', [partNumber, limit])
      : all(this.db, 'SELECT * FROM sap_goods_movements ORDER BY at DESC LIMIT ?', [limit]);
    return rows.map((r: Record<string, any>) => ({
      documentNo: String(r.document_no),
      type: r.type,
      partNumber: String(r.part_number),
      quantity: Number(r.quantity),
      jobId: String(r.job_id ?? ''),
      jobCardNo: String(r.job_card_no ?? ''),
      binCode: String(r.bin_code),
      at: String(r.at),
      actorLabel: String(r.actor_label),
    }));
  }

  listPurchaseOrders(): SapPurchaseOrder[] {
    return all(this.db, 'SELECT * FROM sap_purchase_orders ORDER BY created_at DESC', []).map(
      (r: Record<string, any>) => ({
        poNumber: String(r.po_number),
        partNumber: String(r.part_number),
        description: String(r.description),
        quantity: Number(r.quantity),
        vendor: String(r.vendor),
        status: r.status,
        createdAt: String(r.created_at),
        expectedDeliveryIso: String(r.expected_delivery_at),
      }),
    );
  }

  /** AUD-5.3: goods issue (261) with automatic min-stock PO trigger. */
  issueGoods(input: {
    partNumber: string;
    quantity: number;
    jobId: string;
    jobCardNo: string;
    actorLabel: string;
  }): SapResult {
    const part = this.getPart(input.partNumber);
    if (!part) return { status: 'rejected', detail: `Material ${input.partNumber} not found in SAP` };
    if (part.stockQty < input.quantity) {
      return { status: 'rejected', detail: `Insufficient stock: ${part.stockQty} available, ${input.quantity} required` };
    }
    const documentNo = `GI-${pad(this.countMovements('261') + 1, 6)}`;
    const now = nowIso();
    run(this.db, 'UPDATE sap_parts SET stock_qty = stock_qty - ?, updated_at = ? WHERE part_number = ?', [
      input.quantity,
      now,
      input.partNumber,
    ]);
    run(
      this.db,
      `INSERT INTO sap_goods_movements
        (id, document_no, type, part_number, quantity, job_id, job_card_no, bin_code, at, actor_label, note)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        newId('sapmv'),
        documentNo,
        '261',
        input.partNumber,
        input.quantity,
        input.jobId,
        input.jobCardNo,
        part.binCode,
        now,
        input.actorLabel,
        'Goods issue to job card',
      ],
    );
    const autoPoRaised = this.maybeRaiseAutoPo(input.partNumber);
    return { status: 'confirmed', documentNo, autoPoRaised };
  }

  /** AUD-5.2: goods return (262). */
  returnGoods(input: {
    partNumber: string;
    quantity: number;
    jobId: string;
    jobCardNo: string;
    actorLabel: string;
    reason: string;
  }): SapResult {
    const part = this.getPart(input.partNumber);
    if (!part) return { status: 'rejected', detail: `Material ${input.partNumber} not found in SAP` };
    const documentNo = `GR-${pad(this.countMovements('262') + 1, 6)}`;
    const now = nowIso();
    run(this.db, 'UPDATE sap_parts SET stock_qty = stock_qty + ?, updated_at = ? WHERE part_number = ?', [
      input.quantity,
      now,
      input.partNumber,
    ]);
    run(
      this.db,
      `INSERT INTO sap_goods_movements
        (id, document_no, type, part_number, quantity, job_id, job_card_no, bin_code, at, actor_label, note)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        newId('sapmv'),
        documentNo,
        '262',
        input.partNumber,
        input.quantity,
        input.jobId,
        input.jobCardNo,
        part.binCode,
        now,
        input.actorLabel,
        input.reason,
      ],
    );
    return { status: 'confirmed', documentNo };
  }

  /** Raises a PO when stock has fallen to or below the minimum level. */
  maybeRaiseAutoPo(partNumber: string): boolean {
    const part = this.getPart(partNumber);
    if (!part) return false;
    if (part.stockQty > part.minStockLevel) return false;
    const existing = one<{ c: number }>(
      this.db,
      "SELECT COUNT(*) AS c FROM sap_purchase_orders WHERE part_number = ? AND status = 'AUTO_TRIGGERED'",
      [partNumber],
    );
    if (Number(existing?.c ?? 0) > 0) return false;
    const now = new Date();
    const poNumber = `PO-${pad(Number(one<{ c: number }>(this.db, 'SELECT COUNT(*) AS c FROM sap_purchase_orders', [])?.c ?? 0) + 1, 5)}`;
    run(
      this.db,
      `INSERT INTO sap_purchase_orders
        (po_number, part_number, description, quantity, vendor, status, created_at, expected_delivery_at)
       VALUES (?,?,?,?,?,?,?,?)`,
      [
        poNumber,
        partNumber,
        part.description,
        part.reorderQty,
        part.supplier,
        'AUTO_TRIGGERED',
        now.toISOString(),
        new Date(now.getTime() + 3 * 86_400_000).toISOString(),
      ],
    );
    return true;
  }

  private countMovements(type: '261' | '262'): number {
    return Number(
      one<{ c: number }>(this.db, 'SELECT COUNT(*) AS c FROM sap_goods_movements WHERE type = ?', [type])?.c ?? 0,
    );
  }
}
