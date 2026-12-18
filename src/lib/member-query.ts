/**
 * Classify what a person typed into a member lookup box (Know Your
 * Membership, partner API, admin list) as an email, a phone number,
 * an AMASI membership number, or a name.
 *
 * Why this exists: the old checks were `/^\d{10}$/` for a phone and
 * `parseInt(q)` for everything else. `parseInt("+91 98230 37342")` is 91,
 * so a member searching her own phone with the country code was shown
 * AMASI #91 (Dec 2026, Dr Shilpa Naik #6541 got Dr Parvez Mujawar #91).
 *
 * Rules:
 *  - anything with "@" is an email
 *  - separators (spaces, dashes, dots, brackets) are ignored
 *  - an optional "#" or "AMASI" prefix followed by 1-6 digits is a
 *    membership number, and never when the input starts with "+"
 *  - 7-15 digits (optionally starting with "+" or "00") is a phone; Indian
 *    numbers are also tried as their 10-digit form (+91 / 0091 / 91 / 0
 *    prefixes stripped), because that's how members.phone stores them
 *  - everything else is a name search
 */

export type MemberQuery =
  | { kind: "email"; value: string }
  | { kind: "phone"; candidates: string[] }
  | { kind: "amasi_number"; value: number }
  | { kind: "name"; value: string }

const SEPARATORS = /[\s\-().]/g

export function phoneCandidates(raw: string): string[] | null {
  const compact = raw.trim().replace(SEPARATORS, "")
  const m = /^(\+|00)?(\d{7,15})$/.exec(compact)
  if (!m) return null
  const digits = m[2]
  // Trunk prefix: 09823037342 is just 9823037342.
  if (digits.length === 11 && digits.startsWith("0")) return [digits.slice(1)]
  const out = new Set<string>([digits])
  if (digits.length === 12 && digits.startsWith("91")) out.add(digits.slice(2))
  return [...out]
}

export function classifyMemberQuery(input: string): MemberQuery {
  const q = input.trim()
  if (q.includes("@")) return { kind: "email", value: q }

  const compact = q.replace(SEPARATORS, "")
  const amasi = /^(?:amasi)?#?(\d{1,6})$/i.exec(compact)
  if (amasi && !compact.startsWith("+")) {
    const n = Number(amasi[1])
    if (n > 0) return { kind: "amasi_number", value: n }
  }

  const phones = phoneCandidates(q)
  if (phones) return { kind: "phone", candidates: phones }

  return { kind: "name", value: q }
}
