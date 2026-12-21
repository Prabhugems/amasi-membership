/**
 * Regression test: the /upgrades admin page's "Certificate" / "Email Proof"
 * links.
 *
 *  - Old rows from POST /api/members/upgrade hold a YEAR-long signed URL — a
 *    bearer link that opens the file for anyone, signed in or not. It must
 *    never reach the browser.
 *  - ACM rows (and, now, every new row) hold a bare path. Handed out raw it
 *    became a relative href (/upgrades/upgrades/...) and the link 404'd.
 *  - Both now become a same-origin proxy link that re-checks the admin session.
 *  - The member (email) lookup must not carry the document fields at all.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

let adminSession: unknown = { id: "admin-1" }
vi.mock("@/lib/auth", () => ({
  getAdminSession: vi.fn(async () => adminSession),
  getMemberSession: vi.fn(async () => null),
}))

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 9, resetAt: 0 })),
}))

vi.mock("@/lib/ocr", () => ({ extractTextFromImage: vi.fn() }))

let rows: Record<string, unknown>[] = []
let memberRows: Record<string, unknown>[] = []
let selectedCols = ""
let downloadedPath: string | null = null
let fileType = "application/pdf"
const downloadMock = vi.fn(async (path: string) => {
  downloadedPath = path
  return { data: new Blob(["%PDF-1.4 test"], { type: fileType }), error: null }
})
const signMock = vi.fn()

vi.mock("@/lib/supabase", () => ({
  createAdminClient: vi.fn(() => ({
    from: (table: string) => {
      if (table === "members") {
        const m: Record<string, unknown> = {
          select: () => m,
          in: () => m,
          eq: () => m,
          maybeSingle: async () => ({ data: null, error: null }),
          then: (resolve: (v: unknown) => unknown) => resolve({ data: memberRows, error: null }),
        }
        return m
      }
      if (table !== "membership_upgrades") throw new Error(`Unmocked Supabase table: ${table}`)
      let wantedId: string | null = null
      let rangeFrom: number | null = null
      const listResult = () => ({ data: rangeFrom === null ? rows : rows.slice(rangeFrom, rangeFrom + 1000), error: null })
      const chain: Record<string, unknown> = {
        select: (cols: string) => {
          selectedCols = cols
          return chain
        },
        order: () => chain,
        range: (from: number) => {
          rangeFrom = from
          return chain
        },
        eq: (_col: string, value: string) => {
          wantedId = value
          return chain
        },
        maybeSingle: async () => ({ data: rows.find((r) => r.id === wantedId) ?? null, error: null }),
        then: (resolve: (v: ReturnType<typeof listResult>) => unknown) => resolve(listResult()),
      }
      return chain
    },
    storage: { from: () => ({ download: downloadMock, createSignedUrl: signMock, createSignedUrls: signMock }) },
  })),
}))

import { GET as listUpgrades } from "@/app/api/members/upgrade/route"
import { GET as getDocument } from "@/app/api/members/upgrade/[id]/document/[key]/route"
import { NextRequest } from "next/server"

const LEGACY_SIGNED =
  "https://abc.supabase.co/storage/v1/object/sign/uploads/upgrades/m-1/asi_certificate_1.pdf?token=year-long"

function docRequest(id: string, key: string) {
  return getDocument(new NextRequest(`https://test.local/api/members/upgrade/${id}/document/${key}`), {
    params: Promise.resolve({ id, key }),
  })
}

beforeEach(() => {
  adminSession = { id: "admin-1" }
  downloadMock.mockClear()
  signMock.mockClear()
  downloadedPath = null
  memberRows = []
  fileType = "application/pdf"
  rows = [
    { id: "u-1", asi_certificate_url: LEGACY_SIGNED, asi_email_proof_url: null },
    { id: "u-2", asi_certificate_url: "upgrades/m-2/asi_certificate_2.pdf", asi_email_proof_url: "upgrades/m-2/asi_email_proof_2.png" },
  ]
})

describe("GET /api/members/upgrade — admin list links", () => {
  it("replaces stored URLs and paths with admin proxy links", async () => {
    const res = await listUpgrades(new NextRequest("https://test.local/api/members/upgrade?all=1"))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.data[0].asi_certificate_url).toBe("/api/members/upgrade/u-1/document/certificate")
    expect(body.data[0].asi_email_proof_url).toBeNull()
    expect(body.data[1].asi_certificate_url).toBe("/api/members/upgrade/u-2/document/certificate")
    expect(body.data[1].asi_email_proof_url).toBe("/api/members/upgrade/u-2/document/email-proof")
    const text = JSON.stringify(body)
    expect(text).not.toContain("token=")
    expect(text).not.toContain("supabase")
    expect(signMock).not.toHaveBeenCalled()
  })

  it("all=1 without an admin session is refused", async () => {
    adminSession = null
    const res = await listUpgrades(new NextRequest("https://test.local/api/members/upgrade?all=1"))
    expect(res.status).toBe(401)
  })

  it("member email lookup selects no document columns", async () => {
    rows = [{ id: "u-3", status: "pending" }]
    const res = await listUpgrades(new NextRequest("https://test.local/api/members/upgrade?email=a%40example.com"))
    expect(res.status).toBe(200)
    expect(selectedCols).not.toBe("*")
    expect(selectedCols).not.toContain("asi_certificate_url")
    expect(selectedCols).not.toContain("asi_email_proof_url")
  })
})

describe("GET /api/members/upgrade/[id]/document/[key]", () => {
  it("refuses without an admin session and reads nothing", async () => {
    adminSession = null
    const res = await docRequest("u-2", "certificate")
    expect(res.status).toBe(401)
    expect(downloadMock).not.toHaveBeenCalled()
  })

  it("streams a bare-path row (ACM / new rows) with locked-down headers", async () => {
    const res = await docRequest("u-2", "certificate")
    expect(res.status).toBe(200)
    expect(downloadedPath).toBe("upgrades/m-2/asi_certificate_2.pdf")
    expect(res.headers.get("content-type")).toBe("application/pdf")
    expect(res.headers.get("cache-control")).toBe("private, no-store")
    expect(res.headers.get("x-content-type-options")).toBe("nosniff")
    expect(res.headers.get("content-security-policy")).toContain("sandbox")
  })

  it("streams a legacy year-long signed-URL row by its path", async () => {
    const res = await docRequest("u-1", "certificate")
    expect(res.status).toBe(200)
    expect(downloadedPath).toBe("upgrades/m-1/asi_certificate_1.pdf")
  })

  it("serves an unexpected type as a download, never inline", async () => {
    fileType = "image/svg+xml"
    const res = await docRequest("u-2", "email-proof")
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("application/octet-stream")
    expect(res.headers.get("content-disposition")).toBe("attachment")
  })

  it("404s for an unknown key, a prototype key, a missing row or an empty column", async () => {
    for (const [id, key] of [
      ["u-2", "passport"],
      ["u-2", "__proto__"],
      ["u-2", "constructor"],
      ["nope", "certificate"],
      ["u-1", "email-proof"],
    ]) {
      const res = await docRequest(id, key)
      expect(res.status, `${id}/${key}`).toBe(404)
    }
    expect(downloadMock).not.toHaveBeenCalled()
  })
})
