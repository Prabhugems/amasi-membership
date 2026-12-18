import { describe, it, expect } from "vitest"
import { classifyMemberQuery } from "@/lib/member-query"

describe("classifyMemberQuery", () => {
  it("never reads the +91 country code as AMASI #91", () => {
    for (const q of ["+91 98230 37342", "+919823037342", "+91-98230-37342", "(+91) 9823037342"]) {
      const r = classifyMemberQuery(q)
      expect(r.kind, q).toBe("phone")
      expect(r.kind === "phone" && r.candidates, q).toContain("9823037342")
    }
  })

  it("normalises other Indian phone spellings to the 10-digit number", () => {
    for (const q of ["9823037342", "98230 37342", "98230-37342", "09823037342", "919823037342", "0091 98230 37342"]) {
      const r = classifyMemberQuery(q)
      expect(r.kind, q).toBe("phone")
      expect(r.kind === "phone" && r.candidates, q).toContain("9823037342")
    }
  })

  it("keeps international numbers whole (stored with their country code)", () => {
    const r = classifyMemberQuery("+880 1710 327678")
    expect(r).toEqual({ kind: "phone", candidates: ["8801710327678"] })
  })

  it("reads short digit strings as AMASI numbers", () => {
    expect(classifyMemberQuery("6541")).toEqual({ kind: "amasi_number", value: 6541 })
    expect(classifyMemberQuery("#6541")).toEqual({ kind: "amasi_number", value: 6541 })
    expect(classifyMemberQuery("AMASI 6541")).toEqual({ kind: "amasi_number", value: 6541 })
    expect(classifyMemberQuery(" 91 ")).toEqual({ kind: "amasi_number", value: 91 })
  })

  it("does not treat a +number as an AMASI number", () => {
    expect(classifyMemberQuery("+91").kind).toBe("name")
  })

  it("emails and names pass through", () => {
    expect(classifyMemberQuery(" a@b.com ")).toEqual({ kind: "email", value: "a@b.com" })
    expect(classifyMemberQuery("Shilpa Naik")).toEqual({ kind: "name", value: "Shilpa Naik" })
  })
})
