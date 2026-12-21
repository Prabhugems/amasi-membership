/**
 * Documents attached to a membership_upgrades row, and the same-origin admin
 * link that serves them.
 *
 *   certificate  -> membership_upgrades.asi_certificate_url
 *   email-proof  -> membership_upgrades.asi_email_proof_url
 *   pg-degree    -> membership_upgrades.documents.pg_degree_certificate
 *                   (ACM requests), else members.pg_degree_certificate
 *
 * Rows store a bare storage path (or, on rows from before Dec 2026, a
 * year-long signed URL). Neither is ever sent to the browser: the admin list
 * replaces each with a link to /api/members/upgrade/<id>/document/<key>,
 * which re-checks the admin session and streams the file.
 */

/** URL key -> membership_upgrades column, for the two flat columns. */
export const UPGRADE_DOCUMENT_COLUMNS = {
  certificate: "asi_certificate_url",
  "email-proof": "asi_email_proof_url",
} as const

export type UpgradeColumnKey = keyof typeof UPGRADE_DOCUMENT_COLUMNS
export type UpgradeDocumentKey = UpgradeColumnKey | "pg-degree"

export function isUpgradeColumnKey(key: string): key is UpgradeColumnKey {
  return Object.prototype.hasOwnProperty.call(UPGRADE_DOCUMENT_COLUMNS, key)
}

export function isUpgradeDocumentKey(key: string): key is UpgradeDocumentKey {
  return key === "pg-degree" || isUpgradeColumnKey(key)
}

export function upgradeDocumentHref(upgradeId: string, key: UpgradeDocumentKey): string {
  return `/api/members/upgrade/${encodeURIComponent(upgradeId)}/document/${key}`
}

/** The PG degree path stored on the request itself (ACM requests), if any. */
export function requestPgDegreePath(documents: unknown): string | null {
  if (!documents || typeof documents !== "object") return null
  const v = (documents as Record<string, unknown>).pg_degree_certificate
  return typeof v === "string" && v.trim() ? v : null
}

/**
 * Replace stored document values on admin rows with proxy links. A row with
 * no stored value keeps null, so the page still hides that link.
 */
export function withUpgradeDocumentLinks<T extends Record<string, unknown>>(rows: T[]): T[] {
  return rows.map((row) => {
    const copy: Record<string, unknown> = { ...row }
    const id = typeof row.id === "string" ? row.id : null
    for (const [key, column] of Object.entries(UPGRADE_DOCUMENT_COLUMNS)) {
      const stored = row[column]
      copy[column] = id && typeof stored === "string" && stored.trim() ? upgradeDocumentHref(id, key as UpgradeColumnKey) : null
    }
    return copy as T
  })
}
