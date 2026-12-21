// @auth: admin session required — streams a private upgrade document.
import { NextRequest } from "next/server"
import { createAdminClient } from "@/lib/supabase"
import { getAdminSession } from "@/lib/auth"
import { UPLOADS_BUCKET, toStoragePath } from "@/lib/storage-url"
import { UPGRADE_DOCUMENT_COLUMNS, isUpgradeDocumentKey } from "@/lib/upgrade-documents"

/**
 * GET /api/members/upgrade/[id]/document/[key]
 *
 * The /upgrades admin page's "Certificate" and "Email Proof" links. Same design
 * as /api/applications/[id]/document/[key] (read that route's header for the
 * full reasoning): the bytes are fetched server-side and the admin session is
 * checked on EVERY request, so the browser never holds a signed Supabase URL —
 * a bearer link that opens the file for anyone it is forwarded to.
 *
 * Before this route existed the rows stored a signed URL valid for a YEAR and
 * the page linked to it directly; ACM rows stored a bare path, which the page
 * turned into a relative href that 404'd.
 *
 * THE PATH NEVER COMES FROM THE URL. `key` picks one of two fixed columns on
 * the row; the storage path is whatever that column already holds.
 */

/** What we render inline. No SVG: it would run script on the admin origin. */
const INLINE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"])

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; key: string }> },
) {
  const session = await getAdminSession()
  if (!session) return Response.json({ error: "Unauthorized" }, { status: 401 })

  const { id, key } = await params
  // Own-property lookup only — `key` is caller-controlled.
  if (!isUpgradeDocumentKey(key)) return notFound()
  const column = UPGRADE_DOCUMENT_COLUMNS[key]

  const supabase = createAdminClient()
  const { data: row, error } = await supabase
    .from("membership_upgrades")
    .select(column)
    .eq("id", id)
    .maybeSingle()

  // One shape of "no" for every miss, so the route answers nothing about rows.
  if (error || !row) return notFound()

  // Accepts a bare path (new + ACM rows) or a legacy signed URL (older rows).
  const path = toStoragePath((row as Record<string, unknown>)[column] as string | null)
  if (!path) return notFound()

  const { data: file, error: dlError } = await supabase.storage.from(UPLOADS_BUCKET).download(path)
  if (dlError || !file) {
    // Logged, never echoed: the message carries the storage path.
    console.error("[upgrade-document] download failed", { id, key, error: dlError?.message })
    return notFound()
  }

  const declared = file.type || ""
  const inline = INLINE_TYPES.has(declared)

  return new Response(file.stream(), {
    headers: {
      "Content-Type": inline ? declared : "application/octet-stream",
      "Content-Length": String(file.size),
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition": inline ? "inline" : "attachment",
      "Cache-Control": "private, no-store",
    },
  })
}

function notFound() {
  return Response.json({ error: "Not found" }, { status: 404 })
}
