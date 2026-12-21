import { NextRequest } from "next/server"
import { createAdminClient } from "@/lib/supabase"
import { getAdminSession, getMemberSession } from "@/lib/auth"
import { verifyMemberOwnership } from "@/lib/member-ownership"
import { checkRateLimit } from "@/lib/rate-limit"
import { extractTextFromImage } from "@/lib/ocr"
import { escapeHtml } from "@/lib/html-escape"
import { UPLOADS_BUCKET } from "@/lib/storage-url"
import { requestPgDegreePath, upgradeDocumentHref, withUpgradeDocumentLinks } from "@/lib/upgrade-documents"
import { Resend } from "resend"

/** File-name extension reduced to a few safe characters (same rule as upgrade/acm). */
function safeExt(name: string): string {
  return (name.split(".").pop() || "pdf").replace(/[^a-zA-Z0-9]/g, "").slice(0, 5) || "pdf"
}

function getResend() {
  const key = process.env.RESEND_API_KEY?.trim()
  if (!key) throw new Error("RESEND_API_KEY not configured")
  return new Resend(key)
}

export async function POST(request: NextRequest) {
  try {
    const adminSession = await getAdminSession()
    const memberSession = adminSession ? null : await getMemberSession()
    if (!adminSession && !memberSession) {
      return Response.json({ error: "Unauthorized" }, { status: 401 })
    }

    const formData = await request.formData()
    const dataStr = formData.get("data") as string

    if (!dataStr) {
      return Response.json({ status: false, message: "No data provided" }, { status: 400 })
    }

    const data = JSON.parse(dataStr)
    const { memberId, amasiNumber, memberName, memberEmail, asiMembershipNo, asiState } = data

    if (!memberId || !amasiNumber || !memberEmail || !asiMembershipNo) {
      return Response.json({ status: false, message: "Missing required fields" }, { status: 400 })
    }

    const supabase = createAdminClient()

    // If a member is submitting, ensure they own this memberId
    if (!adminSession && memberSession?.email) {
      const owns = await verifyMemberOwnership(supabase, memberSession.email as string, memberId)
      if (!owns) {
        return Response.json({ error: "Forbidden" }, { status: 403 })
      }
    }

    // Verify member exists and is ALM (try by id first, then by amasi_number)
    let member = null
    let memberError = null

    const { data: m1, error: e1 } = await supabase
      .from("members")
      .select("id, membership_type, amasi_number, name, email")
      .eq("id", memberId)
      .single()

    if (m1) {
      member = m1
    } else {
      // Fallback: try by amasi_number
      const { data: m2, error: e2 } = await supabase
        .from("members")
        .select("id, membership_type, amasi_number, name, email")
        .eq("amasi_number", parseInt(amasiNumber))
        .single()
      member = m2
      memberError = e2
    }

    if (memberError || !member) {
      return Response.json({ status: false, message: "Member not found" }, { status: 404 })
    }

    const memberType = (member.membership_type || "").toUpperCase()
    if (!memberType.includes("ALM") && !memberType.includes("ASSOCIATE")) {
      return Response.json({ status: false, message: "Only ALM members can upgrade to LM" }, { status: 400 })
    }

    // Check for existing pending/approved upgrade
    const { data: existing } = await supabase
      .from("membership_upgrades")
      .select("id, status")
      .eq("member_id", memberId)
      .in("status", ["pending", "pending_review", "approved"])
      .limit(1)

    if (existing && existing.length > 0) {
      const s = existing[0].status
      if (s === "approved") {
        return Response.json({ status: false, message: "Your upgrade has already been approved" }, { status: 400 })
      }
      return Response.json({ status: false, message: "You already have a pending upgrade request" }, { status: 400 })
    }

    // Upload files to Supabase Storage. Store the bare object PATH, never a
    // signed URL: a stored signed URL is a bearer link that works without
    // sign-in for its whole lifetime (these used to be valid for a year).
    // The admin list links to an admin-checked proxy instead (GET below).
    let asiCertificateUrl: string | null = null
    let asiEmailProofUrl: string | null = null

    // Helper: validate file (5 MB max, magic bytes for JPG/PNG/PDF)
    const validateFile = async (file: File, label: string) => {
      if (file.size > 5 * 1024 * 1024) {
        return `${label} exceeds 5 MB limit`
      }
      const hdr = new Uint8Array(await file.slice(0, 8).arrayBuffer())
      const ok = (hdr[0] === 0xFF && hdr[1] === 0xD8) || // JPEG
        (hdr[0] === 0x89 && hdr[1] === 0x50 && hdr[2] === 0x4E && hdr[3] === 0x47) || // PNG
        (hdr[0] === 0x25 && hdr[1] === 0x50 && hdr[2] === 0x44 && hdr[3] === 0x46) // PDF
      return ok ? null : `${label}: only JPG, PNG, and PDF files are accepted`
    }

    const asiCertFile = formData.get("asi_certificate") as File | null
    if (asiCertFile && asiCertFile.size > 0) {
      const err = await validateFile(asiCertFile, "ASI certificate")
      if (err) return Response.json({ status: false, message: err }, { status: 400 })
      const ext = safeExt(asiCertFile.name)
      const path = `upgrades/${memberId}/asi_certificate_${Date.now()}.${ext}`
      const { error: uploadError } = await supabase.storage
        .from(UPLOADS_BUCKET)
        .upload(path, asiCertFile, { upsert: true })
      if (!uploadError) asiCertificateUrl = path
    }

    const asiEmailFile = formData.get("asi_email_proof") as File | null
    if (asiEmailFile && asiEmailFile.size > 0) {
      const err = await validateFile(asiEmailFile, "ASI email proof")
      if (err) return Response.json({ status: false, message: err }, { status: 400 })
      const ext = safeExt(asiEmailFile.name)
      const path = `upgrades/${memberId}/asi_email_proof_${Date.now()}.${ext}`
      const { error: uploadError } = await supabase.storage
        .from(UPLOADS_BUCKET)
        .upload(path, asiEmailFile, { upsert: true })
      if (!uploadError) asiEmailProofUrl = path
    }

    // AI verification with OCR
    let aiVerified = false
    let aiConfidence: "high" | "medium" | "low" = "low"
    let aiNotes: string[] = []

    const asiNumTrimmed = asiMembershipNo.trim()
    const asiFormatValid = asiNumTrimmed.length >= 2 && asiNumTrimmed.length <= 20
    const hasCertificate = !!asiCertificateUrl

    // Run OCR on the ASI certificate if uploaded
    let ocrText = ""
    if (asiCertFile && asiCertFile.size > 0) {
      try {
        const buffer = Buffer.from(await asiCertFile.arrayBuffer())
        const ocrResult = await extractTextFromImage(buffer, asiCertFile.name)
        if (ocrResult.success) {
          ocrText = ocrResult.text.toLowerCase()
        }
      } catch (e) {
        console.error("OCR error:", e)
      }
    }

    // Scoring: 4 checks. Format + "uploaded" are free points, so the score
    // alone must NOT drive auto-approval (a member's own MCI certificate
    // contains their name and would reach 3/4). Auto-approval below requires
    // the three evidence flags that actually bind the document to the claim.
    let score = 0
    let numberMatch = false
    let nameMatch = false
    let asiDocLooksValid = false

    // Check 1: ASI number format valid
    if (asiFormatValid) {
      score++
      aiNotes.push("ASI number format valid")
    } else {
      aiNotes.push("ASI number format invalid")
    }

    // Check 2: Certificate uploaded
    if (hasCertificate) {
      score++
      aiNotes.push("Certificate uploaded")
    } else {
      aiNotes.push("No certificate uploaded")
    }

    // Check 3: ASI number found in certificate OCR text
    if (ocrText) {
      const asiNumClean = asiNumTrimmed.replace(/[^a-zA-Z0-9]/g, "").toLowerCase()
      const asiNumDigits = asiNumTrimmed.replace(/\D/g, "")
      if (ocrText.includes(asiNumClean) || (asiNumDigits.length >= 3 && ocrText.includes(asiNumDigits))) {
        score++
        numberMatch = true
        aiNotes.push("ASI number found in certificate")
      } else {
        aiNotes.push("ASI number NOT found in certificate text")
      }

      // Check 4: Member name found in certificate
      const memberNameLower = (memberName || member.name || "").toLowerCase()
      const nameParts = memberNameLower.split(/\s+/).filter((p: string) => p.length > 2)
      const nameMatches = nameParts.filter((p: string) => ocrText.includes(p)).length
      if (nameMatches >= 2 || (nameParts.length === 1 && nameMatches === 1)) {
        score++
        nameMatch = true
        aiNotes.push("Member name found in certificate")
      } else {
        aiNotes.push("Member name NOT found in certificate text")
      }

      // Check if it's actually an ASI document
      const asiKeywords = ["association of surgeons", "asi", "surgeon", "membership"]
      const hasAsiKeyword = asiKeywords.some(k => ocrText.includes(k))
      asiDocLooksValid = hasAsiKeyword
      if (!hasAsiKeyword) {
        score = Math.max(0, score - 1)
        aiNotes.push("Document may not be an ASI certificate")
      }
    } else if (hasCertificate) {
      aiNotes.push("OCR could not read certificate — manual review needed")
    }

    // Determine confidence
    if (score >= 3 && numberMatch && nameMatch && asiDocLooksValid) {
      aiVerified = true
      aiConfidence = "high"
    } else if (score >= 2) {
      // Includes score>=3 without full evidence: route to admin review.
      aiVerified = false
      aiConfidence = "medium"
    } else {
      aiVerified = false
      aiConfidence = "low"
    }

    // Generate upgrade number
    const date = new Date().toISOString().slice(0, 10).replace(/-/g, "")
    const code = Math.random().toString(36).substring(2, 6).toUpperCase()
    const upgradeNumber = `UPG-${date}-${code}`

    // Insert upgrade record
    const upgradeRecord = {
      upgrade_number: upgradeNumber,
      member_id: memberId,
      amasi_number: amasiNumber,
      member_name: memberName || member.name,
      member_email: memberEmail || member.email,
      from_type: "ALM",
      to_type: "LM",
      asi_membership_no: asiNumTrimmed,
      asi_state: asiState || null,
      asi_certificate_url: asiCertificateUrl,
      asi_email_proof_url: asiEmailProofUrl,
      ai_verified: aiVerified,
      ai_confidence: aiConfidence,
      review_notes: aiNotes.join("; "),
      status: "pending_review",
    }

    const { data: upgrade, error: insertError } = await supabase
      .from("membership_upgrades")
      .insert(upgradeRecord)
      .select()
      .single()

    if (insertError) {
      console.error("Upgrade insert error:", insertError)
      return Response.json({ status: false, message: "Failed to create upgrade request" }, { status: 500 })
    }

    let autoApproved = false

    // Auto-approve if AI verified with high confidence
    if (aiVerified && aiConfidence === "high") {
      // Update member to LM
      const { error: memberUpdateError } = await supabase
        .from("members")
        .update({
          membership_type: "LM",
          asi_membership_no: asiNumTrimmed,
          asi_state: asiState || null,
          voting_eligible: true,
          updated_at: new Date().toISOString(),
        })
        .eq("id", memberId)

      if (!memberUpdateError) {
        // Update upgrade record to approved
        const { error: autoApproveError } = await supabase
          .from("membership_upgrades")
          .update({
            status: "approved",
            reviewed_at: new Date().toISOString(),
            review_notes: "Auto-approved by AI verification (high confidence)",
          })
          .eq("id", upgrade.id)

        if (autoApproveError) {
          console.error("Failed to mark upgrade as auto-approved:", autoApproveError)
          return Response.json({ status: false, message: "Failed to update upgrade status" }, { status: 500 })
        }

        autoApproved = true

        // Send approval email
        try {
          const resend = getResend()
          await resend.emails.send({
            from: process.env.RESEND_FROM_EMAIL?.trim() || "AMASI <noreply@amasi.org>",
            to: memberEmail || member.email,
            subject: `AMASI Membership Upgraded to Life Member`,
            html: `
              <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px;">
                <div style="text-align: center; margin-bottom: 24px;">
                  <h1 style="color: #0f766e; margin: 0;">AMASI</h1>
                  <p style="color: #666; font-size: 14px;">Association of Minimal Access Surgeons of India</p>
                </div>
                <h2 style="color: #1a1a1a;">Membership Upgraded!</h2>
                <p style="color: #555;">Dear ${escapeHtml(memberName || member.name)},</p>
                <p style="color: #555;">Your AMASI membership has been upgraded from <strong>Associate Life Member (ALM)</strong> to <strong>Life Member (LM)</strong>.</p>
                <div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 12px; padding: 24px; text-align: center; margin: 24px 0;">
                  <p style="color: #666; font-size: 13px; margin: 0 0 8px;">Membership Status</p>
                  <p style="font-size: 24px; font-weight: bold; color: #0f766e; margin: 0;">Life Member (LM)</p>
                  <p style="color: #666; font-size: 13px; margin: 8px 0 0;">AMASI #${escapeHtml(String(amasiNumber))}</p>
                </div>
                <p style="color: #555; font-size: 14px;">You are now eligible for voting rights and all Life Member benefits.</p>
                <hr style="border: none; border-top: 1px solid #e5e5e5; margin: 24px 0;" />
                <p style="color: #999; font-size: 12px; text-align: center;">Association of Minimal Access Surgeons of India</p>
              </div>
            `,
          })
        } catch (emailErr) {
          console.error("Upgrade approval email error:", emailErr)
        }
      } else {
        console.error("Failed to update member for auto-approve:", memberUpdateError)
        // Still mark as pending_review if member update failed
        const { error: fallbackError } = await supabase
          .from("membership_upgrades")
          .update({ status: "pending_review" })
          .eq("id", upgrade.id)
        if (fallbackError) {
          console.error("Failed to reset upgrade status to pending_review:", fallbackError)
          const Sentry = await import("@sentry/nextjs")
          Sentry.captureException(fallbackError, {
            tags: { route: "members/upgrade", op: "upgrade-status-fallback" },
            extra: { upgradeId: upgrade.id },
          })
          return Response.json({ status: false, message: "Failed to update upgrade status" }, { status: 500 })
        }
      }
    } else {
      // Set to pending_review for admin
      const { error: pendingError } = await supabase
        .from("membership_upgrades")
        .update({ status: "pending_review" })
        .eq("id", upgrade.id)
      if (pendingError) {
        console.error("Failed to set upgrade status to pending_review:", pendingError)
        const Sentry = await import("@sentry/nextjs")
        Sentry.captureException(pendingError, {
          tags: { route: "members/upgrade", op: "upgrade-status-pending" },
          extra: { upgradeId: upgrade.id },
        })
        return Response.json({ status: false, message: "Failed to update upgrade status" }, { status: 500 })
      }
    }

    return Response.json({
      status: true,
      // Explicit fields only: the member's reply carries no document
      // references, and a column added to the table later stays out too.
      upgrade: {
        id: upgrade.id,
        upgrade_number: upgrade.upgrade_number,
        from_type: upgrade.from_type,
        to_type: upgrade.to_type,
        created_at: upgrade.created_at,
        status: autoApproved ? "approved" : "pending_review",
      },
      auto_approved: autoApproved,
      message: autoApproved
        ? "Your membership has been upgraded to Life Member!"
        : "Your upgrade request has been submitted and is pending admin review.",
    })
  } catch (error: any) {
    console.error("Upgrade error:", error)
    return Response.json({ status: false, message: error.message || "Failed to process upgrade request" }, { status: 500 })
  }
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const email = searchParams.get("email")
    const all = searchParams.get("all")

    const supabase = createAdminClient()

    const isAdmin = all === "1"

    if (isAdmin) {
      const adminSession = await getAdminSession()
      if (!adminSession) {
        return Response.json({ status: false, message: "Unauthorized" }, { status: 401 })
      }
    } else {
      // Rate limit non-admin lookups
      const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown"
      const rl = await checkRateLimit(`upgrade-lookup:${ip}`, 10, 15 * 60 * 1000)
      if (!rl.allowed) {
        return Response.json({ status: false, message: "Too many requests" }, { status: 429 })
      }
    }

    // Members see only safe columns (no documents); the admin path is below.
    const selectCols =
      "id, upgrade_number, member_id, amasi_number, member_name, member_email, from_type, to_type, asi_membership_no, asi_state, ai_verified, ai_confidence, status, created_at, updated_at"

    if (isAdmin) {
      const rows = await fetchAllUpgrades(supabase)
      if (!rows) {
        return Response.json({ status: false, message: "Failed to fetch upgrades" }, { status: 500 })
      }
      return Response.json({ status: true, data: await adminRows(supabase, rows) })
    }

    if (!email) {
      return Response.json({ status: false, message: "Email or all=1 parameter required" }, { status: 400 })
    }

    const { data, error } = await supabase
      .from("membership_upgrades")
      .select(selectCols)
      .order("created_at", { ascending: false })
      .eq("member_email", email)

    if (error) {
      console.error("Upgrade list error:", error)
      return Response.json({ status: false, message: "Failed to fetch upgrades" }, { status: 500 })
    }

    return Response.json({ status: true, data: data || [] })
  } catch (error: any) {
    console.error("Upgrade GET error:", error)
    return Response.json({ status: false, message: error.message }, { status: 500 })
  }
}

type Admin = ReturnType<typeof createAdminClient>
type Row = Record<string, unknown>

const PAGE = 1000

/**
 * Every upgrade row, newest first. A plain select stops at PostgREST's
 * 1000-row cap, which silently hid the oldest requests and made the
 * Approved / Rejected counts wrong once the table passed 1000 rows.
 */
async function fetchAllUpgrades(supabase: Admin): Promise<Row[] | null> {
  const out: Row[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("membership_upgrades")
      .select("*")
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) {
      console.error("Upgrade list error:", error)
      return null
    }
    out.push(...((data || []) as Row[]))
    if (!data || data.length < PAGE) return out
  }
}

const isPendingStatus = (s: unknown) => s === "pending" || s === "pending_review"

/**
 * Admin view of the rows. Document values become admin-checked proxy links
 * (rows hold a bare path or a legacy year-long signed URL; neither leaves this
 * route). Pending rows also carry what the reviewer needs to apply the
 * upgrade rules (src/lib/upgrade-rules.ts): the member's CURRENT type and
 * whether a PG degree certificate exists on the request or on the member.
 */
async function adminRows(supabase: Admin, rows: Row[]): Promise<Row[]> {
  const memberIds = Array.from(
    new Set(rows.filter((r) => isPendingStatus(r.status)).map((r) => r.member_id).filter((v): v is string => typeof v === "string")),
  )
  const members = new Map<string, { membership_type: string | null; pg_degree_certificate: string | null }>()
  // Batches of 200 ids keep each request URL well under PostgREST's limit.
  for (let i = 0; i < memberIds.length; i += 200) {
    const { data, error } = await supabase
      .from("members")
      .select("id, membership_type, pg_degree_certificate")
      .in("id", memberIds.slice(i, i + 200))
    if (error) console.error("Upgrade list member lookup error:", error)
    for (const m of (data || []) as Row[]) {
      members.set(m.id as string, {
        membership_type: (m.membership_type as string | null) ?? null,
        pg_degree_certificate: (m.pg_degree_certificate as string | null) ?? null,
      })
    }
  }

  return withUpgradeDocumentLinks(rows).map((row, i) => {
    const original = rows[i]
    const { documents: _documents, ...rest } = row
    void _documents
    const member = typeof original.member_id === "string" ? members.get(original.member_id) : undefined
    const hasPg = !!requestPgDegreePath(original.documents) || !!member?.pg_degree_certificate?.trim()
    return {
      ...rest,
      member_current_type: member ? member.membership_type : null,
      has_pg_degree: hasPg,
      pg_degree_url: hasPg && typeof original.id === "string" ? upgradeDocumentHref(original.id, "pg-degree") : null,
    }
  })
}
