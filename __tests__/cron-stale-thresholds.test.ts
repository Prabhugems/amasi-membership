import { describe, it, expect } from "vitest"
import { isHeartbeatStale } from "@/lib/cron-stale-thresholds"

const H = 60 * 60 * 1000
const now = Date.UTC(2026, 11, 12, 12)

describe("isHeartbeatStale", () => {
  it("weekly digest is not stale 5 days after its last run", () => {
    expect(isHeartbeatStale("mou-weekly-digest", now - 110 * H, now)).toBe(false)
  })
  it("weekly digest is stale after 8+ days", () => {
    expect(isHeartbeatStale("mou-weekly-digest", now - 200 * H, now)).toBe(true)
  })
  it("daily reminders are stale after 36h+", () => {
    expect(isHeartbeatStale("mou-report-reminders", now - 37 * H, now)).toBe(true)
    expect(isHeartbeatStale("mou-report-reminders", now - 30 * H, now)).toBe(false)
  })
  it("never-run job is stale", () => {
    expect(isHeartbeatStale("mou-weekly-digest", null, now)).toBe(true)
  })
  it("unknown job throws", () => {
    expect(() => isHeartbeatStale("nope", now, now)).toThrow()
  })
})
