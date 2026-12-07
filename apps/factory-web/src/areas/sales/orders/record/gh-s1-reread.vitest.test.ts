import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// gh-s1-reread (glitch hunt 12-07, theme T2): the order page reads itself again after MY act, and the resync (the stream back, or the
// 30 s poll on a server without it) reads what a live event would — never the order under typed work.
const here = dirname(fileURLToPath(import.meta.url))
const read = (path: string) => readFileSync(join(here, path), 'utf8')

describe('gh-s1-reread: the order page after my act and on the resync', () => {
  const page = read('./OrderRecord.tsx')

  it('A9 · B3 · F3 · F4: every write of the page reads the production read, the work-order changes and the band again', () => {
    expect(page).toContain('        } else await load()\n        afterWriteRef.current() // gh-s1-reread (A9, B3, F3, F4)\n')
    expect(page).toContain('  afterWriteRef.current = () => {\n    production.again(PRODUCTION_PARTS)')
    expect(page).toContain('    production.again(PRODUCTION_PARTS)\n    productionActs.rereadChanges()\n    flow.actions.onBaskets?.()\n    flow.again()\n  }')
  })

  it('A3: the resync reads the order BESIDE typed work (a newer version says "Changed by … · Reload"), never under it', () => {
    expect(page).toContain('  reconnectRef.current = () => {\n    if (typedOpen()) {')
    expect(page).toContain('if (!value || fresh.version <= value.version) return')
    expect(page).toContain('    } else void load()\n    production.again(PRODUCTION_PARTS)')
    expect(page).toContain('    setReadinessAgain((count) => count + 1)\n    flow.again() // gh-s1-reread (E3, B4)')
    // the live path and the resync share ONE rule of what holds typed work
    expect(page).toContain('  runPartsRef.current = (parts) => {\n    const typed = typedOpen()\n')
  })

  it('A4: a re-read under "Before → after" keeps its snapshots', () => {
    expect(page).toContain("if (dialogRef.current?.kind !== 'compare') setAmendments(null)")
  })

  it('E3: an approval event reads the design again (the floor events read the baskets: owr-gh-s2-order-reads)', () => {
    expect(page).toContain("if (parts.includes('changes')) flow.rereadDesign()")
  })

  it('A8: Print and start reads the baskets and the production read at once', () => {
    expect(page).toContain('        onPrintStarted: (said) => {\n          void load()\n          afterWriteRef.current()')
  })

  it('Reload (and a leg act, Ship the whole order: owr-gh-s2-order-reads) reads the order and all beside it', () => {
    expect(page).toContain('        onReload: () => {\n          void load()\n          flow.rereadLegs()\n          afterWriteRef.current()')
  })

  it('the band reads its notices and design again on the page’s word; the log follows the order', () => {
    const flow = read('./band/use-order-flow.ts')
    expect(flow).toContain('const again = useCallback(() => setTurn((count) => count + 1), [])')
    expect(flow).toContain('}, [orderId, readNotices, turn])')
    expect(flow).toContain('}, [orderId, seesApprovals, readDesign, turn])')
    expect(flow).toContain('logAgain: `${order.version}:${turn}`')
  })

  it('A11: Give the graphics to the designer reads the people on the order again', () => {
    expect(read('./band/use-order-flow.ts')).toContain("peopleChanged({ recordType: 'SalesOrder', recordId: orderId })")
  })

  it('B4: the log reads again and keeps its rows until the answer (no "Reading…" flash)', () => {
    const hook = read('../../../../lib/change-log/use-change-log.ts')
    expect(hook).toContain("if (shown.current !== read || latest.current.status !== 'ready') setState(CHANGE_LOG_START)")
    expect(hook).toContain('}, [read, turn, again])')
  })

  it('C3 · C4: Waive and Open for payment read the order again (not the parts alone)', () => {
    expect(read('./use-money-acts.ts')).toContain('    reload: () => void load(),\n')
  })
})
