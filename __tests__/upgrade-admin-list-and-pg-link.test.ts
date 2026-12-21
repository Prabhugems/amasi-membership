import { describe, it, expect, beforeEach, vi } from "vitest"

let adminSession: unknown = { id: "admin-1" }
vi.mock("@/lib/auth", () => ({
  getAdminSession: vi.fn(async () => adminSession),
  getMemberSession: vi.fn(async () => null),
}))
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: vi.fn(async () => ({ allowed: true })) }))
vi.mock("@/lib/ocr", () => ({ extractTextFromImage: vi.fn() }))

let upgrades: Record<string, unknown>[] = []
let members: Record<string, unknown>[] = []
let downloaded: string | null = null
const rangeCalls: number[] = []
const download = vi.fn(async (p: string) => {
  downloaded = p
  return { data: new Blob(["%PDF"], { type: "application/pdf" }), error: null }
})

vi.mock("@/lib/supabase", () => ({
  createAdminClient: vi.fn(() => ({
    from: (table: string) => {
      let wantedId: string | null = null
      let from: number | null = null
      const isUp = table === "membership_upgrades"
      if (!isUp && table !== "members") throw new Error(`Unmocked Supabase table: ${table}`)
      const src = () => (isUp ? upgrades : members)
      const c: Record<string, unknown> = {
        select: () => c,
        order: () => c,
        in: () => c,
        eq: (_k: string, v: string) => {
          wantedId = v
          return c
        },
        range: (f: number) => {
          from = f
          rangeCalls.push(f)
          return c
        },
        maybeSingle: async () => ({ data: src().find((r) => r.id === wantedId) ?? null, error: null }),
        then: (res: (v: unknown) => unknown) =>
          res({ data: from === null ? src() : src().slice(from, from + 1000), error: null }),
      }
      return c
    },
    storage: { from: () => ({ download }) },
  })),
}))

import { GET as list } from "@/app/api/members/upgrade/route"
import { GET as doc } from "@/app/api/members/upgrade/[id]/document/[key]/route"
import { NextRequest } from "next/server"

beforeEach(() => {
  adminSession = { id: "a" }
  rangeCalls.length = 0
  downloaded = null
  download.mockClear()
  upgrades = []
  members = []
})

describe("admin list paging and enrichment", () => {
  it("returns all 1500 rows across pages", async () => {
    upgrades = Array.from({ length: 1500 }, (_, i) => ({ id: `u-${i}`, status: "approved", member_id: `m-${i}`, documents: null }))
    const res = await list(new NextRequest("https://t.local/api/members/upgrade?all=1"))
    const body = await res.json()
    expect(body.data).toHaveLength(1500)
    expect(rangeCalls).toEqual([0, 1000])
  })

  it("exactly 1000 rows needs a second (empty) page and returns 1000", async () => {
    upgrades = Array.from({ length: 1000 }, (_, i) => ({ id: `u-${i}`, status: "approved" }))
    const body = await (await list(new NextRequest("https://t.local/api/members/upgrade?all=1"))).json()
    expect(body.data).toHaveLength(1000)
  })

  it("pending rows get member_current_type / has_pg_degree / pg_degree_url; documents dropped", async () => {
    upgrades = [
      { id: "u-1", status: "pending", member_id: "m-1", documents: { pg_degree_certificate: "upgrades/m-1/pg.pdf", other: "x" } },
      { id: "u-2", status: "pending_review", member_id: "m-2", documents: null },
      { id: "u-3", status: "pending", member_id: "m-3", documents: {} },
    ]
    members = [
      { id: "m-1", membership_type: "ACM", pg_degree_certificate: null },
      { id: "m-2", membership_type: "ALM", pg_degree_certificate: "members/m-2/pg.pdf" },
      { id: "m-3", membership_type: "ACM", pg_degree_certificate: "  " },
    ]
    const body = await (await list(new NextRequest("https://t.local/api/members/upgrade?all=1"))).json()
    const [a, b, c] = body.data
    expect(a).toMatchObject({ member_current_type: "ACM", has_pg_degree: true, pg_degree_url: "/api/members/upgrade/u-1/document/pg-degree" })
    expect(b).toMatchObject({ member_current_type: "ALM", has_pg_degree: true, pg_degree_url: "/api/members/upgrade/u-2/document/pg-degree" })
    expect(c).toMatchObject({ member_current_type: "ACM", has_pg_degree: false, pg_degree_url: null })
    for (const r of body.data) expect(r).not.toHaveProperty("documents")
    const text = JSON.stringify(body)
    expect(text).not.toContain("upgrades/m-1/pg.pdf")
    expect(text).not.toContain("members/m-2/pg.pdf")
  })

  it("member email lookup unchanged: no enrichment fields, no documents column", async () => {
    upgrades = [{ id: "u-1", status: "pending", member_email: "a@t.com" }]
    const body = await (await list(new NextRequest("https://t.local/api/members/upgrade?email=a%40t.com"))).json()
    expect(body.data[0]).not.toHaveProperty("has_pg_degree")
    expect(rangeCalls).toHaveLength(0)
  })
})

describe("pg-degree document proxy", () => {
  const req = (id: string) =>
    doc(new NextRequest(`https://t.local/api/members/upgrade/${id}/document/pg-degree`), {
      params: Promise.resolve({ id, key: "pg-degree" }),
    })

  beforeEach(() => {
    upgrades = [
      { id: "u-1", member_id: "m-1", documents: { pg_degree_certificate: "upgrades/m-1/pg.pdf" } },
      { id: "u-2", member_id: "m-2", documents: null },
      { id: "u-3", member_id: "m-3", documents: null },
    ]
    members = [
      { id: "m-1", pg_degree_certificate: "members/m-1/other.pdf" },
      { id: "m-2", pg_degree_certificate: "members/m-2/pg.pdf" },
      { id: "m-3", pg_degree_certificate: null },
    ]
  })

  it("serves the request's own path first", async () => {
    const res = await req("u-1")
    expect(res.status).toBe(200)
    expect(downloaded).toBe("upgrades/m-1/pg.pdf")
  })
  it("falls back to the member's path", async () => {
    const res = await req("u-2")
    expect(res.status).toBe(200)
    expect(downloaded).toBe("members/m-2/pg.pdf")
  })
  it("404s when neither exists, or the row is unknown", async () => {
    expect((await req("u-3")).status).toBe(404)
    expect((await req("nope")).status).toBe(404)
    expect(download).not.toHaveBeenCalled()
  })
  it("401s without admin and reads nothing", async () => {
    adminSession = null
    expect((await req("u-1")).status).toBe(401)
    expect(download).not.toHaveBeenCalled()
  })
})
