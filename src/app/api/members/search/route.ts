import { NextRequest } from "next/server"
import * as Sentry from "@sentry/nextjs"
import { createAdminClient } from "@/lib/supabase"
import { getAdminSession, getMemberSession } from "@/lib/auth"
import { checkRateLimit } from "@/lib/rate-limit"
import { MEMBER_SELECT, PUBLIC_SELECT, SELF_SELECT } from "@/lib/member-search-fields"
import { signRecordsFields, MEMBER_DOCUMENT_FIELDS } from "@/lib/storage-url"
import { classifyMemberQuery } from "@/lib/member-query"

// Union of fields the response mapper reads off a Supabase row. Every
// field is optional because the SELECT varies by auth tier (admin = *,
// member = MEMBER_SELECT, anonymous = PUBLIC_SELECT) and some columns
// only exist on certain rows. Used to type the mapper without `any`.
type MemberRow = {
  id?: string
  name?: string
  amasi_number?: number
  salutation?: string | null
  profile_photo?: string | null
  pg_degree?: string | null
  mci_council_number?: string | null
  date_of_birth?: string | null
  gender?: string | null
  phone?: string | number | null
  mobile_code?: string | null
  application_no?: string | null
  membership_type?: string | null
  city?: string | null
  status?: string | null
  state?: string | null
  application_date?: string | null
  created_at?: string | null
  joining_date?: string | null
  zone?: string | null
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams
  const query = searchParams.get("q")

  if (!query) {
    return Response.json({ status: false, message: "Query parameter 'q' is required", data: [] }, { status: 400 })
  }

  // Auth-aware field selection: admins get the full record, authenticated
  // members get contact fields, anonymous callers get the limited public set.
  const adminSession = await getAdminSession()
  const memberSession = adminSession ? null : await getMemberSession()
  const isAdmin = !!adminSession
  const isMember = !!memberSession

  // Rate limit non-admin callers. Authed members get a higher ceiling to
  // accommodate type-as-you-go mobile search; anonymous callers stay at the
  // original web-widget cap.
  if (!isAdmin) {
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown"
    const limit = isMember ? 120 : 30
    const rl = await checkRateLimit(`members-search:${ip}`, limit, 15 * 60 * 1000)
    if (!rl.allowed) {
      return Response.json({ status: false, message: "Too many requests", data: [] }, { status: 429 })
    }
  }

  try {
    const supabase = createAdminClient()
    // Phone with country code / spaces ("+91 98230 37342") is a phone, never
    // an AMASI number: parseInt used to read it as #91. See lib/member-query.
    const parsed = classifyMemberQuery(query)

    const selectFields = isAdmin ? "*" : isMember ? MEMBER_SELECT : PUBLIC_SELECT

    // .throwOnError() routes Postgres/PostgREST errors into the outer
    // catch where they reach Sentry. Without it, a column typo on the
    // SELECT list (the `mobile` regression in 49bbbfe) returned data=null
    // here and the response below masqueraded as a clean "No data found".
    let data: unknown[] | null = null

    if (parsed.kind === "email") {
      const { data: result } = await supabase
        .from("members")
        .select(selectFields)
        .ilike("email", parsed.value)
        .limit(1)
        .throwOnError()
      data = result
    } else if (parsed.kind === "phone") {
      const { data: result } = await supabase
        .from("members")
        .select(selectFields)
        .in("phone", parsed.candidates)
        .limit(1)
        .throwOnError()
      data = result
    } else if (parsed.kind === "amasi_number") {
      const { data: result } = await supabase
        .from("members")
        .select(selectFields)
        .eq("amasi_number", parsed.value)
        .limit(1)
        .throwOnError()
      data = result
    } else {
      const { data: result } = await supabase
        .from("members")
        .select(selectFields)
        .ilike("name", `%${parsed.value}%`)
        .order("name", { ascending: true })
        .limit(30)
        .throwOnError()
      data = result
    }

    // Members get the full profile of THEIR OWN row only (matched on the
    // session email); every other row stays at MEMBER_SELECT.
    if (isMember && data && data.length > 0) {
      const sessionEmail = String((memberSession as { email?: string } | null)?.email ?? "").trim().toLowerCase()
      if (sessionEmail) {
        data = await Promise.all(
          data.map(async (row) => {
            const r = row as { id?: string; email?: string | null }
            if (!r.id || (r.email ?? "").trim().toLowerCase() !== sessionEmail) return row
            const { data: full } = await supabase
              .from("members")
              .select(SELF_SELECT)
              .eq("id", r.id)
              .limit(1)
              .throwOnError()
            const own = full?.[0] as unknown as Record<string, unknown> | undefined
            return own ? { ...r, ...own } : row
          })
        )
      }
    }

    if (data && data.length > 0) {
      const rows = (data as unknown as MemberRow[]).map((m: MemberRow) => ({
          ...m,
          _id: m.id, // Supabase row ID for update API
          profile_incomplete: !m.pg_degree && !m.mci_council_number && !m.date_of_birth && !m.gender,
          // Map to match old API field names for compatibility
          membership_no: m.amasi_number,
          first_name: m.name?.split(" ")[0] || "",
          middle_name: "",
          last_name: m.name?.split(" ").slice(1).join(" ") || "",
          salutation: m.salutation || "Dr.",
          mobile: String(m.phone || ""),
          mobile_code: m.mobile_code || "+91",
          dob: m.date_of_birth || "",
          application_no: m.application_no || "",
          membership_type: m.membership_type || "",
          city: m.city || "",
          application_name: (() => {
            const t = m.membership_type
            if (t === "LM") return "Life Member"
            if (t === "ALM") return "Associate Life Member"
            if (t === "ACM") return "Associate Candidate Member"
            if (t === "ILM") return "International Life Member"
            return t || ""
          })(),
          status_name: m.status === "active" ? "Membership Number Allotted" : m.status,
          is_active: m.status === "active",
          state_name: m.state || "",
          mci_council_number: m.mci_council_number || "",
          member_reg_date: m.application_date || m.created_at,
          joining_date: m.joining_date || m.created_at,
          zone: m.zone || "",
        }))

      // Phase B: sign document columns at the API boundary. PUBLIC_SELECT
      // carries profile_photo and the admin branch selects "*", so this
      // response surfaces stored document values to a browser. One batched
      // round trip for the whole page of results.
      const signedRows = await signRecordsFields(rows, MEMBER_DOCUMENT_FIELDS)

      return Response.json({
        status: true,
        message: "Member found",
        data: signedRows,
      })
    }

    return Response.json({ status: false, message: "No data found.", data: [] })
  } catch (error: unknown) {
    console.error("Member search error:", error)
    Sentry.captureException(error, {
      tags: { flow: "members_search", tier: isAdmin ? "admin" : isMember ? "member" : "public" },
    })
    return Response.json({ status: false, message: "Search failed", data: [] }, { status: 500 })
  }
}
