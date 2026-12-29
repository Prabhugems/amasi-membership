import { describe, it, expect } from "vitest"
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"

// Writing innerHTML on an element React drew takes its children away behind React's back; the next re-render then
// crashes the page with "removeChild ... not a child of this node" (the Apply page did, AMASI-MEMBERSHIP-G).
function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    return e.isDirectory() ? tsxFiles(p) : p.endsWith(".tsx") ? [p] : []
  })
}

describe("screens never edit the page behind React's back", () => {
  it("no screen assigns innerHTML or outerHTML", () => {
    const files = tsxFiles(path.resolve(__dirname, "../src"))
    expect(files.length).toBeGreaterThan(50)
    const bad = files.filter((f) => /\.(inner|outer)HTML\s*=[^=]/.test(readFileSync(f, "utf8")))
    expect(bad).toEqual([])
  })
})
