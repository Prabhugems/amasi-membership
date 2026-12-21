/**
 * What each membership upgrade needs before it may be approved.
 *
 * Owner's rule (21 Dec 2026):
 *   - ALM -> LM : the ASI number is enough.
 *   - ACM -> LM : PG degree certificate AND ASI number.
 *   - ACM -> ALM: PG degree certificate.
 *   - Without a PG degree certificate nobody is converted to LM or ALM
 *     (an ALM already holds one; that is how they became ALM).
 *
 * Pure and client-safe: the /upgrades page uses it to show the checklist and
 * grey out Approve, and PATCH /api/members/upgrade/[id] uses the SAME function
 * to refuse the approval, so the two can never disagree.
 */

export type UpgradeTier = "ACM" | "ALM" | "LM"

export const TIER_LABEL: Record<UpgradeTier, string> = {
  ACM: "Associate Candidate Member",
  ALM: "Associate Life Member",
  LM: "Life Member",
}

/**
 * Normalise a stored membership type. Accepts shortcodes and the long display
 * values some legacy rows carry. ACM is checked first because "Associate
 * Candidate Member" also contains "Associate". ILM and anything unknown -> null.
 */
export function classifyTier(value: string | null | undefined): UpgradeTier | null {
  const v = (value || "").trim().toUpperCase()
  if (!v) return null
  if (v === "ACM" || v.includes("CANDIDATE")) return "ACM"
  if (v === "ALM" || (v.includes("ASSOCIATE") && v.includes("LIFE"))) return "ALM"
  if (v === "LM" || v === "LIFE MEMBER") return "LM"
  return null
}

export interface UpgradeFacts {
  fromType: string | null | undefined
  toType: string | null | undefined
  /** The member's membership_type right now. */
  memberType: string | null | undefined
  /** A PG degree certificate is on the request or already on the member. */
  hasPgDegree: boolean
  asiMembershipNo: string | null | undefined
  amasiNumber: string | number | null | undefined
  hasAsiCertificate: boolean
}

export interface Requirement {
  key: "member_type" | "pg_degree" | "asi_number" | "asi_certificate"
  label: string
  met: boolean
  /** false = shown for information only, does not block approval. */
  required: boolean
  /** Why it is not met, when that is more than "missing". */
  detail?: string
}

function isAllowed(from: UpgradeTier | null, to: UpgradeTier | null): boolean {
  return (from === "ALM" && to === "LM") || (from === "ACM" && to === "LM") || (from === "ACM" && to === "ALM")
}

export function upgradeRequirements(f: UpgradeFacts): Requirement[] {
  const from = classifyTier(f.fromType)
  const to = classifyTier(f.toType)
  const current = classifyTier(f.memberType)
  const reqs: Requirement[] = []

  reqs.push({
    key: "member_type",
    label: `Member is ${from ?? f.fromType ?? "?"} now`,
    met: !!from && current === from,
    required: true,
    detail: current === from ? undefined : `Member is ${current ?? f.memberType ?? "unknown"} now, request says ${from ?? f.fromType ?? "?"}`,
  })

  const needsPg = from === "ACM"
  if (needsPg) {
    reqs.push({ key: "pg_degree", label: "PG degree certificate", met: f.hasPgDegree, required: true })
  }

  if (to === "LM") {
    const asi = (f.asiMembershipNo || "").trim()
    const sameAsAmasi = !!asi && f.amasiNumber != null && asi === String(f.amasiNumber).trim()
    reqs.push({
      key: "asi_number",
      label: "ASI number",
      met: !!asi && !sameAsAmasi,
      required: true,
      detail: sameAsAmasi ? "ASI number is the same as the AMASI number" : undefined,
    })
    reqs.push({ key: "asi_certificate", label: "ASI certificate", met: f.hasAsiCertificate, required: false })
  }

  return reqs
}

/** Plain-language reasons approval must be refused. Empty = may approve. */
export function approvalBlockers(f: UpgradeFacts): string[] {
  const from = classifyTier(f.fromType)
  const to = classifyTier(f.toType)
  if (!isAllowed(from, to)) {
    return [`${f.fromType || "?"} → ${f.toType || "?"} is not an upgrade that can be approved`]
  }
  return upgradeRequirements(f)
    .filter((r) => r.required && !r.met)
    .map((r) => r.detail || `${r.label} is missing`)
}
