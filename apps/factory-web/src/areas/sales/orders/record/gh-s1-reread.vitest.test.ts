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
    expect(page).toContain('    productionActs.rereadChanges() // F4')
    expect(page).toContain('    flow.again() // A5, A6, B4, E3')
  })

  it('A3: the resync reads the order BESIDE typed work (a newer version says "Changed by … · Reload"), never under it', () => {
    expect(page).toContain('  reconnectRef.current = () => {\n    if (typedOpen()) {')
    expect(page).toContain('if (!value || fresh.version <= value.version) return')
    expect(page).toContain('    } else void load()\n    afterWriteRef.current()\n  }')
    // the live path and the resync share ONE rule of what holds typed work
    expect(page).toContain('  runPartsRef.current = (parts) => {\n    const typed = typedOpen()\n')
  })

  it('A4: a re-read under "Before → after" keeps its snapshots', () => {
    expect(page).toContain("if (dialogRef.current?.kind !== 'compare') setAmendments(null)")
  })

  it('A6 · E3: a floor event reads the baskets again; an approval event reads the design again', () => {
    expect(page).toContain("if (parts.includes('work') || parts.includes('quality')) flow.actions.onBaskets?.()")
    expect(page).toContain("if (parts.includes('changes')) flow.rereadDesign()")
  })

  it('A8: Print and start reads the baskets and the production read at once', () => {
    expect(page).toContain('          void load()\n          afterWriteRef.current() // gh-s1-reread (A8)')
  })

  it('A5: It arrived / Send on reads the page again (the leg window passes its done)', () => {
    expect(read('./shipments/WarehouseLegWindow.tsx')).toContain('{...(onDone ? { onDone } : {})}')
    expect(read('./band/ActWindows.tsx')).toContain('{...(onLegDone ? { onDone: onLegDone } : {})}')
    expect(read('./view/OrderRecordView.tsx')).toContain('onLegDone={actions?.onReload /* gh-s1-reread (A5) */}')
    expect(page).toContain('        onReload: () => {\n          void load()\n          afterWriteRef.current()\n        },')
  })

  it('the band reads its legs, baskets, notices and design again on the page’s word; the log follows the order', () => {
    const flow = read('./band/use-order-flow.ts')
    expect(flow).toContain('const again = useCallback(() => setTurn((count) => count + 1), [])')
    expect(flow).toContain('}, [api, orderId, status, seesShipping, turn])')
    expect(flow).toContain('}, [api, orderId, status, locale, basketsRead, turn])')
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
