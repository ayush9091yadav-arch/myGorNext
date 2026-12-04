import type { SapParam } from '../sap/sap-reader.js';

/** The SAP read for activating a firm (SELECT only; the SapReader guard checks it again). */
export const FIRM_SQL = `SELECT T0."CardCode", T0."CardName", T0."GroupCode" FROM OCRD T0 WHERE T0."CardCode" = @c AND T0."CardType" = 'C'`;

/** SAP business-partner groups for GroNext's own accounts; never a partner firm. */
export const INTERNAL_GROUPS = new Set(['109', '110']);

/** The part of SapReader the firm lookup uses (a fake in tests). */
export interface FirmSap {
  query<T>(text: string, params?: Record<string, SapParam>): Promise<T[]>;
}

export type SapFirm =
  { found: false } | { found: true; name: string; sapGroup: number; internal: boolean };

/** Looks a CardCode up in SAP (read-only). Throws if SAP cannot be reached. */
export async function lookupSapFirm(sap: FirmSap, cardCode: string): Promise<SapFirm> {
  const rows = await sap.query<{ CardCode: string; CardName: string; GroupCode: number }>(
    FIRM_SQL,
    { c: cardCode },
  );
  const bp = rows[0];
  if (bp === undefined) return { found: false };
  return {
    found: true,
    name: bp.CardName,
    sapGroup: bp.GroupCode,
    internal: INTERNAL_GROUPS.has(String(bp.GroupCode)),
  };
}
