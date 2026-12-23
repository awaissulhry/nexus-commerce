import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-gh-s2-press-after-typing (glitch hunt 2026-12-07, research-S2.md row F7): in the shipment window a typed field saves on blur —
 * the collection's driver name and plate (collection/view/CollectionPart.tsx), a parcel's tracking number, the expected day. The save
 * set `busy`, so the press that blurred the field ("Ship it" right after typing the name) landed on a held button
 * (packages/ui Button: a held button stops its click) and was lost. Now a typed field's save never holds the acts; an act pressed
 * meanwhile waits for the saves, then goes with the shipment as read after them (its new version — never a 409 "changed meanwhile").
 * No DOM in these tests (environment node): the window is pinned in its source.
 */

const window = readFileSync(new URL('./ShipmentWindow.tsx', import.meta.url), 'utf8')

describe('owr-gh-s2-press-after-typing — a typed field saves without holding the acts', () => {
  it('the name, the plate, a tracking number and the expected day save through `save`, never through `run`', () => {
    expect(window).toContain("const collect = (body: CollectionWrite) => save((row) => recordCollection(api, row.id, { version: row.version, ...body }, key()), t('collect.saved'))")
    expect(window).toContain('onEta: (value) => save((row) => setExpectedArrival(')
    expect(window).toContain('onTracking: (parcelId, number) => save((row) => typeTrackingNumber(')
    expect(window).not.toMatch(/onEta: \(value\) => void run\(|onTracking: \(parcelId, number\) => void run\(|=> void run\(\(row\) => recordCollection\(api, row\.id, \{ version: row\.version, \.\.\.body \}/)
  })

  it('a save never sets busy (the act stays pressable); saves go one after another', () => {
    expect(window).toContain('if (!field) holdActs(true)')
    expect(window).toContain('if (!field) holdActs(false)')
    expect(window).toContain('const mine = (saving.current ?? Promise.resolve(true)).then(() => runNow(work, done, undefined, true))')
    expect(window).toMatch(/void mine\.finally\(\(\) => \{\n {6}if \(saving\.current === mine\) saving\.current = null\n {4}\}\)/)
    // Only holdActs sets busy (with its ref, read by an act that waited).
    expect(window.match(/setBusy\(/g)).toHaveLength(1)
  })
})

describe('owr-gh-s2-press-after-typing — an act pressed meanwhile waits, then goes with the new read', () => {
  it('every act (run) and Mark delivered wait for the saves first', () => {
    const run = window.slice(window.indexOf('const run = async ('), window.indexOf('const runNow = async ('))
    expect(run).toContain('    if (saving.current) await saving.current\n    return runNow(work, done, again, false, atTheDoor)\n  }')
    expect(window).toMatch(/const deliver = async \(override\?: OverrideInput\)[^\n]*\n {4}if \(saving\.current\) await saving\.current[^\n]*\n {4}const now = readsRef\.current\n {4}if \(!now \|\| busyRef\.current\) return 'refused'/)
  })

  it('the act reads the shipment the save left (the read is kept in a ref at once), never the render it was pressed in', () => {
    expect(window).toContain('readsRef.current = next')
    expect(window.indexOf('readsRef.current = next')).toBeLessThan(window.indexOf('setReads(next)'))
    expect(window).toMatch(/const now = readsRef\.current\n {4}if \(!now \|\| busyRef\.current\) return false\n {4}if \(!field\) holdActs\(true\)\n {4}setProblem\(null\)\n {4}try \{\n {6}await work\(now\.shipment\)/)
    expect(window).toContain('await typeStatus(api, now.shipment.id, { version: now.shipment.version,')
  })
})
