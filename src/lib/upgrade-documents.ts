/**
 * Documents attached to a membership_upgrades row (ASI certificate, ASI email
 * proof), and the same-origin admin link that serves them.
 *
 * Rows store a bare storage path (or, on rows from before Dec 2026, a
 * year-long signed URL). Neither is ever sent to the browser: the admin list
 * replaces each with a link to /api/members/upgrade/<id>/document/<key>,
 * which re-checks the admin session and streams the file.
 */

/** URL key -> membership_upgrades column. Nothing else is addressable. */
export const UPGRADE_DOCUMENT_COLUMNS = {
  certificate: "asi_certificate_url",
  "email-proof": "asi_email_proof_url",
} as const

export type UpgradeDocumentKey = keyof typeof UPGRADE_DOCUMENT_COLUMNS

export function isUpgradeDocumentKey(key: string): key is UpgradeDocumentKey {
  return Object.prototype.hasOwnProperty.call(UPGRADE_DOCUMENT_COLUMNS, key)
}

export function upgradeDocumentHref(upgradeId: string, key: UpgradeDocumentKey): string {
  return `/api/members/upgrade/${encodeURIComponent(upgradeId)}/document/${key}`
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
      copy[column] = id && typeof stored === "string" && stored.trim() ? upgradeDocumentHref(id, key as UpgradeDocumentKey) : null
    }
    return copy as T
  })
}
