import { describe, it, expect, beforeEach, vi } from "vitest"

vi.mock("@/lib/auth", () => ({ getAdminSession: vi.fn(async () => ({ email: "a@t.com", name: "A" })) }))
const logAdminAction = vi.fn(async () => undefined)
vi.mock("@/lib/audit-log", () => ({ logAdminAction: (...a: unknown[]) => logAdminAction(...(a as [])) }))
vi.mock("@/lib/whatsapp", () => ({ sendMemberApprovedWhatsApp: vi.fn(async () => undefined) }))
const sendMock = vi.fn(async () => ({ data: { id: "e" }, error: null }))
vi.mock("resend", () => ({ Resend: class { emails = { send: sendMock } } }))

process.env.RESEND_API_KEY = "re_test"
let upgradeRow: Record<string, unknown> | null = null
let memberRow: Record<string, unknown> | null = null
let memberUpdates: Record<string, unknown>[] = []
let upgradeUpdates: Record<string, unknown>[] = []

vi.mock("@/lib/supabase", () => ({
  createAdminClient: vi.fn(() => ({
    from: (table: string) => {
      if (table === "membership_upgrades") {
        return {
          select: () => ({ eq: () => ({ single: async () => ({ data: upgradeRow, error: upgradeRow ? null : { message: "nf" } }) }) }),
          update: (v: Record<string, unknown>) => {
            upgradeUpdates.push(v)
            return { eq: async () => ({ error: null }) }
          },
        }
      }
      if (table === "members") {
        return {
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: memberRow, error: null }), single: async () => ({ data: { phone: null, amasi_number: 1 }, error: null }) }) }),
          update: (v: Record<string, unknown>) => {
            memberUpdates.push(v)
            return { eq: async () => ({ error: null }) }
          },
        }
      }
      throw new Error(`Unmocked Supabase table: ${table}`)
    },
  })),
}))

import { PATCH } from "@/app/api/members/upgrade/[id]/route"
import { NextRequest } from "next/server"

function call(action: string, notes?: string) {
  return PATCH(
    new NextRequest("https://t.local/api/members/upgrade/u-1", { method: "PATCH", body: JSON.stringify({ action, notes }) }),
    { params: Promise.resolve({ id: "u-1" }) },
  )
}

beforeEach(() => {
  memberUpdates = []
  upgradeUpdates = []
  sendMock.mockClear()
  logAdminAction.mockClear()
  upgradeRow = {
    id: "u-1", member_id: "m-1", member_name: "Dr X", member_email: "x@t.com", amasi_number: 18001,
    from_type: "ACM", to_type: "LM", status: "pending", asi_membership_no: "ASI-9", asi_state: "KA",
    asi_certificate_url: null, documents: { pg_degree_certificate: "upgrades/m-1/pg.pdf" },
  }
  memberRow = { membership_type: "ACM", pg_degree_certificate: null, asi_member_certificate: null }
})

async function expectRefused(res: Response) {
  expect(res.status).toBe(400)
  const body = await res.json()
  expect(body.status).toBe(false)
  expect(body.blockers.length).toBeGreaterThan(0)
  expect(memberUpdates).toHaveLength(0)
  expect(upgradeUpdates).toHaveLength(0)
  expect(sendMock).not.toHaveBeenCalled()
  return body
}

describe("PATCH approve — rule gate", () => {
  it("refuses ACM->LM without a PG degree anywhere", async () => {
    upgradeRow!.documents = null
    const body = await expectRefused(await call("approve"))
    expect(body.blockers).toEqual(["PG degree certificate is missing"])
  })
  it("refuses ACM->LM without an ASI number", async () => {
    upgradeRow!.asi_membership_no = ""
    const body = await expectRefused(await call("approve"))
    expect(body.blockers).toEqual(["ASI number is missing"])
  })
  it("refuses when member type differs from from_type", async () => {
    memberRow!.membership_type = "LM"
    await expectRefused(await call("approve"))
  })
  it("refuses ASI number equal to AMASI number", async () => {
    upgradeRow!.asi_membership_no = "18001"
    await expectRefused(await call("approve"))
  })
  it("allows ALM->LM with ASI number and no PG", async () => {
    upgradeRow = { ...upgradeRow!, from_type: "ALM", documents: null }
    memberRow = { membership_type: "ALM", pg_degree_certificate: null, asi_member_certificate: null }
    const res = await call("approve")
    expect(res.status).toBe(200)
    expect(memberUpdates[0]).toMatchObject({ membership_type: "LM", voting_eligible: true, asi_membership_no: "ASI-9" })
    expect(memberUpdates[0]).not.toHaveProperty("pg_degree_certificate")
    expect(upgradeUpdates[0]).toMatchObject({ status: "approved" })
  })
  it("ACM->LM copies request PG path onto member that has none", async () => {
    const res = await call("approve")
    expect(res.status).toBe(200)
    expect(memberUpdates[0].pg_degree_certificate).toBe("upgrades/m-1/pg.pdf")
  })
  it("does not overwrite an existing member PG degree", async () => {
    memberRow!.pg_degree_certificate = "members/m-1/existing.pdf"
    const res = await call("approve")
    expect(res.status).toBe(200)
    expect(memberUpdates[0]).not.toHaveProperty("pg_degree_certificate")
  })
  it("ACM->LM with PG only on the member is allowed and copies nothing", async () => {
    upgradeRow!.documents = null
    memberRow!.pg_degree_certificate = "members/m-1/existing.pdf"
    expect((await call("approve")).status).toBe(200)
    expect(memberUpdates[0]).not.toHaveProperty("pg_degree_certificate")
  })
  it("copies ASI certificate only when member has none (LM)", async () => {
    upgradeRow!.asi_certificate_url = "upgrades/m-1/asi.pdf"
    expect((await call("approve")).status).toBe(200)
    expect(memberUpdates[0].asi_member_certificate).toBe("upgrades/m-1/asi.pdf")
  })
  it("ACM->ALM approves with PG, member becomes ALM, not voting", async () => {
    upgradeRow = { ...upgradeRow!, to_type: "ALM", asi_membership_no: null }
    expect((await call("approve")).status).toBe(200)
    expect(memberUpdates[0]).toMatchObject({ membership_type: "ALM", voting_eligible: false })
  })
})

describe("PATCH reject", () => {
  it("rejects without running rule checks (no PG, wrong type)", async () => {
    upgradeRow!.documents = null
    memberRow!.membership_type = "LM"
    const res = await call("reject", "Final PG certificate needed")
    expect(res.status).toBe(200)
    expect(upgradeUpdates[0]).toMatchObject({ status: "rejected", review_notes: "Final PG certificate needed" })
    expect(memberUpdates).toHaveLength(0)
    expect(sendMock).toHaveBeenCalledTimes(1)
  })
})
