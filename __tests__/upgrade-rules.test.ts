import { describe, it, expect } from "vitest"
import { approvalBlockers, classifyTier, upgradeRequirements, type UpgradeFacts } from "@/lib/upgrade-rules"

const base: UpgradeFacts = {
  fromType: "ACM",
  toType: "LM",
  memberType: "ACM",
  hasPgDegree: true,
  asiMembershipNo: "ASI-77",
  amasiNumber: 18001,
  hasAsiCertificate: false,
}
const f = (o: Partial<UpgradeFacts> = {}): UpgradeFacts => ({ ...base, ...o })

describe("classifyTier", () => {
  it("maps codes and long names", () => {
    expect(classifyTier("ACM")).toBe("ACM")
    expect(classifyTier(" acm ")).toBe("ACM")
    expect(classifyTier("Associate Candidate Member")).toBe("ACM")
    expect(classifyTier("ALM")).toBe("ALM")
    expect(classifyTier("Associate Life Member")).toBe("ALM")
    expect(classifyTier("LM")).toBe("LM")
    expect(classifyTier("Life Member")).toBe("LM")
  })
  it("ILM, unknown and empty are null", () => {
    expect(classifyTier("ILM")).toBeNull()
    expect(classifyTier("Overseas")).toBeNull()
    expect(classifyTier("")).toBeNull()
    expect(classifyTier(null)).toBeNull()
    expect(classifyTier(undefined)).toBeNull()
  })
})

describe("approvalBlockers", () => {
  it("ALM -> LM with ASI number and no PG is allowed", () => {
    expect(approvalBlockers(f({ fromType: "ALM", memberType: "ALM", hasPgDegree: false }))).toEqual([])
  })
  it("ALM -> LM without ASI number is blocked", () => {
    expect(approvalBlockers(f({ fromType: "ALM", memberType: "ALM", hasPgDegree: false, asiMembershipNo: "  " }))).toHaveLength(1)
    expect(approvalBlockers(f({ fromType: "ALM", memberType: "ALM", asiMembershipNo: null }))).toHaveLength(1)
  })
  it("ACM -> LM needs PG and ASI", () => {
    expect(approvalBlockers(f())).toEqual([])
    expect(approvalBlockers(f({ hasPgDegree: false }))).toEqual(["PG degree certificate is missing"])
    expect(approvalBlockers(f({ asiMembershipNo: "" }))).toEqual(["ASI number is missing"])
    expect(approvalBlockers(f({ hasPgDegree: false, asiMembershipNo: "" }))).toHaveLength(2)
  })
  it("ACM -> ALM needs PG only; ASI not required", () => {
    expect(approvalBlockers(f({ toType: "ALM", asiMembershipNo: null }))).toEqual([])
    expect(approvalBlockers(f({ toType: "ALM", hasPgDegree: false }))).toEqual(["PG degree certificate is missing"])
  })
  it("member type must match from_type", () => {
    const b = approvalBlockers(f({ memberType: "LM" }))
    expect(b).toHaveLength(1)
    expect(b[0]).toContain("Member is LM now")
    expect(approvalBlockers(f({ memberType: null }))).toHaveLength(1)
    expect(approvalBlockers(f({ memberType: "Associate Candidate Member" }))).toEqual([])
  })
  it("ASI number equal to AMASI number counts as missing", () => {
    expect(approvalBlockers(f({ asiMembershipNo: "18001" }))).toEqual(["ASI number is the same as the AMASI number"])
    expect(approvalBlockers(f({ asiMembershipNo: " 18001 ", amasiNumber: "18001" }))).toHaveLength(1)
  })
  it("ASI certificate is optional", () => {
    expect(approvalBlockers(f({ hasAsiCertificate: false }))).toEqual([])
    const r = upgradeRequirements(f()).find((x) => x.key === "asi_certificate")
    expect(r).toMatchObject({ required: false, met: false })
  })
  it("disallowed transitions are blocked", () => {
    for (const [from, to] of [["LM", "LM"], ["ALM", "ALM"], ["LM", "ALM"], ["ALM", "ACM"], ["ILM", "LM"], ["XYZ", "LM"], [null, null]] as const) {
      const b = approvalBlockers(f({ fromType: from, toType: to, memberType: from }))
      expect(b, `${from}->${to}`).toHaveLength(1)
      expect(b[0]).toContain("not an upgrade")
    }
  })
  it("ILM member never converts even with all documents", () => {
    expect(approvalBlockers(f({ fromType: "ILM", memberType: "ILM" }))).not.toEqual([])
  })
})
