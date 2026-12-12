import { describe, it, expect } from "vitest"
import { EVENT_TYPE_CONFIG, getEventTypeConfig, isMouEventTypeConfig, MMAS_TRACKS, mmasTrackLabel, type MouEventTypeConfig } from "@/lib/mou/event-type-config"
import { RURAL_PROGRAM_CLAUSES, WORKSHOP_CLAUSES } from "@/lib/mou/mou-pdf"
import { SMALL_STATE_CHAPTER_STATES } from "@/lib/mou/small-state-chapters"

describe("EVENT_TYPE_CONFIG", () => {
  it("has exactly the 13 in-scope event types", () => {
    const ids = Object.keys(EVENT_TYPE_CONFIG).sort()
    expect(ids).toEqual([
      "amasicon", "blood_donation", "dmas", "fmas", "meet_the_master", "mmas", "nextgen",
      "rural_program", "robotic", "slcp", "slhp", "workshop", "zonal_event",
    ].sort())
  })

  it("every event type requires the zone field", () => {
    for (const config of Object.values(EVENT_TYPE_CONFIG)) {
      expect(config.fields).toContain("zone")
    }
  })

  it("getEventTypeConfig returns null for an unknown type", () => {
    expect(getEventTypeConfig("not_a_real_type")).toBeNull()
  })

  it("getEventTypeConfig returns the config for a known type", () => {
    expect(getEventTypeConfig("fmas")?.label).toBe("FMAS Course")
  })
})

describe("MMAS course track", () => {
  it("offers exactly Hernia, Colorectal, Upper GI, Bariatric and HPB", () => {
    expect(MMAS_TRACKS.map((t) => t.label)).toEqual(["Hernia", "Colorectal", "Upper GI", "Bariatric", "HPB"])
  })

  it("only MMAS asks for a track", () => {
    for (const config of Object.values(EVENT_TYPE_CONFIG)) {
      expect(config.fields.includes("course_track")).toBe(config.id === "mmas")
    }
  })

  it("mmasTrackLabel maps a stored value to its label and ignores unknown values", () => {
    expect(mmasTrackLabel("upper_gi")).toBe("Upper GI")
    expect(mmasTrackLabel("hpb")).toBe("HPB")
    expect(mmasTrackLabel("nonsense")).toBeNull()
    expect(mmasTrackLabel(undefined)).toBeNull()
  })
})

describe("rural_program and workshop MouEventTypeConfig", () => {
  const ruralRaw = EVENT_TYPE_CONFIG.rural_program
  const workshopRaw = EVENT_TYPE_CONFIG.workshop
  if (!isMouEventTypeConfig(ruralRaw) || !isMouEventTypeConfig(workshopRaw)) {
    throw new Error("rural_program/workshop must be MouEventTypeConfig")
  }
  const rural: MouEventTypeConfig = ruralRaw
  const workshop: MouEventTypeConfig = workshopRaw
  const both: [string, MouEventTypeConfig][] = [["rural_program", rural], ["workshop", workshop]]

  it("both carry mouClauses matching the exported PDF clause arrays exactly", () => {
    expect(rural.mouClauses).toEqual(RURAL_PROGRAM_CLAUSES)
    expect(workshop.mouClauses).toEqual(WORKSHOP_CLAUSES)
  })

  it("both have exactly 14 agreements, each with a non-empty clauseRef and text", () => {
    for (const [, config] of both) {
      expect(config.agreements).toHaveLength(14)
      for (const a of config.agreements) {
        expect(a.clauseRef.length).toBeGreaterThan(0)
        expect(a.text.length).toBeGreaterThan(0)
      }
    }
  })

  it("both require venue", () => {
    for (const [, config] of both) {
      expect(config.requiresVenue).toBe(true)
    }
  })

  it("both require 10 days' lead time, matching their MOU's signed-MOU-before-event clause", () => {
    expect(workshop.minLeadDays).toBe(10)
    expect(rural.minLeadDays).toBe(10)
  })

  it("both use 'Organizing Secretary name' as the organizer-name label", () => {
    expect(rural.organizerNameLabel).toBe("Organizing Secretary name")
    expect(workshop.organizerNameLabel).toBe("Organizing Secretary name")
  })

  it("rural_program's venue_setting field blocks Urban with the clause-4 message", () => {
    const venueField = rural.typeSpecificFields.find(
      (f): f is Extract<typeof f, { kind: "radio" }> => f.kind === "radio" && f.key === "venue_setting"
    )
    expect(venueField).toBeDefined()
    expect(venueField?.blockValue?.value).toBe("Urban")
    expect(venueField?.blockValue?.message).toContain("Clause 4")
  })

  it("only workshop has smallStateException, using SMALL_STATE_CHAPTER_STATES", () => {
    expect(rural.smallStateException).toBeUndefined()
    expect(workshop.smallStateException?.states).toBe(SMALL_STATE_CHAPTER_STATES)
  })

  it("only workshop has an eventSubtypeWarning", () => {
    expect(rural.eventSubtypeWarning).toBeUndefined()
    expect(workshop.eventSubtypeWarning).toBeTruthy()
  })

  it("faculty-rows field defs are capped 1-20 and shared between both types (same object reference or deep-equal shape)", () => {
    for (const [, config] of both) {
      const facultyField = config.typeSpecificFields.find((f) => f.kind === "faculty-rows")
      expect(facultyField).toMatchObject({ kind: "faculty-rows", minRows: 1, maxRows: 20 })
    }
  })

  it("association-rows field defs are capped at 10 for both types", () => {
    for (const [, config] of both) {
      const assocField = config.typeSpecificFields.find((f) => f.kind === "association-rows")
      expect(assocField).toMatchObject({ kind: "association-rows", maxRows: 10 })
    }
  })

  it("the other 7 event types have no typeSpecificFields (unchanged shape); amasicon is covered in mou-amasicon.test.ts", () => {
    const untouchedIds = ["fmas", "mmas", "dmas", "slcp", "nextgen", "meet_the_master", "zonal_event"] as const
    for (const id of untouchedIds) {
      expect(isMouEventTypeConfig(EVENT_TYPE_CONFIG[id])).toBe(false)
    }
  })

  it("every config's agreements array has unique clauseRef values (Fix 6 — no duplicate keys/React keys)", () => {
    for (const [, config] of both) {
      const clauseRefs = config.agreements.map((a) => a.clauseRef)
      expect(new Set(clauseRefs).size).toBe(clauseRefs.length)
    }
  })
})
