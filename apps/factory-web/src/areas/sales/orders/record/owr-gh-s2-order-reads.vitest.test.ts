import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-gh-s2-order-reads (glitch hunt 2026-12-07, research-S2.md T3 T4 T5 F1 F4): the live server only polls (no server-sent events),
 * so the order page reads itself again after its own acts and on the poll — never waiting for an event that does not come.
 *   F1  "It arrived at the warehouse" moves the leg, not the order's status: the band reads its legs again after the act.
 *   F4  "Ship the whole order" made a draft: the page reads itself again at once (onMade).
 *   T3  after "Print and start the work…": the production read and the baskets board, not only the order.
 *   T4  a floor event reads the baskets board (the department tiles, Production now, the Baskets rows).
 *   T5  the poll / a reconnect reads what an event could touch; a failed re-read keeps what is shown (owr-b-40).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-gh-s2-order-reads: the order page reads itself again with no live events', () => {
  it('F1: the legs are read again on rereadLegs (a leg act, a shipment event, the poll), and a failed re-read keeps them', () => {
    const flow = read('./band/use-order-flow.ts')
    expect(flow).toContain('const rereadLegs = useCallback(() => setLegsRead((count) => count + 1), [])')
    expect(flow).toContain('}, [api, orderId, status, seesShipping, legsRead])')
    expect(flow).toContain('if (legsFor.current !== orderId) setLegs(null)')
    expect(flow).toContain('if (!order) return { model: null, actions: {}, designOverride, designLook, rereadDesign, rereadLegs, again, rereadNotices }') // gh-s1-reread: + again; gh-s1-rest (S1-A14): + rereadNotices
    expect(flow).toContain('rereadLegs, // owr-gh-s2-order-reads (F1, T5)')
  })

  it('F1 + F4: the band windows tell the page when they did something; the page reads the order, its legs and its baskets', () => {
    const windows = read('./band/ActWindows.tsx')
    expect(windows).toContain("<ShipWholeOrderWindow open={open === 'ship'} onClose={onClose} companyId={companyId} orderId={orderId} {...(onDone ? { onMade: onDone } : {})} />")
    expect(windows).toContain("act={open === 'arrived' ? 'ARRIVED' : 'SEND_ON'} {...(onDone ? { onDone } : {})} />")
    expect(read('./shipments/WarehouseLegWindow.tsx')).toContain('<LegActWindow open={open} onClose={onClose} act={act} salesOrderId={orderId} {...(onDone ? { onDone } : {})} />')
    const ways = read('./shipments/ShipWholeOrderWindow.tsx')
    expect(ways).toContain('onMade?.() // owr-gh-s2-order-reads (F4)')
    // the made draft is announced right after the create answered, never on a refusal
    expect(ways.indexOf('onMade?.() // owr-gh-s2-order-reads (F4)')).toBeGreaterThan(ways.indexOf('const shipment = await createShipment(api, body, key.current.key)'))
    expect(ways.indexOf('onMade?.() // owr-gh-s2-order-reads (F4)')).toBeLessThan(ways.indexOf('const said = writeProblem(error)'))
    expect(read('./view/OrderRecordView.tsx')).toContain('onPrintStarted={actions?.onPrintStarted} {...(actions?.onReload ? { onDone: actions.onReload } : {})} deliver=')
    const page = read('./OrderRecord.tsx')
    // gh-s1-reread: the baskets come with the rest of what a write moves (afterWriteRef: production, the work-order changes, the baskets, the design)
    expect(page).toMatch(/onReload: \(\) => \{\n\s+void load\(\)\n\s+flow\.rereadLegs\(\)\n\s+afterWriteRef\.current\(\)[^\n]*\n\s+\},/)
    expect(page).toContain('  afterWriteRef.current = () => {\n    production.again(PRODUCTION_PARTS)\n    productionActs.rereadChanges()\n    flow.actions.onBaskets?.()')
  })

  it('T3: after Print and start, the production read and the baskets board are read again', () => {
    const page = read('./OrderRecord.tsx')
    expect(page).toMatch(/onPrintStarted: \(said\) => \{\n\s+void load\(\)\n\s+afterWriteRef\.current\(\)/) // gh-s1-reread: production (all parts) + the baskets, in afterWriteRef
  })

  it('T4: a floor event (work, lines, quality) reads the baskets board; a shipment event reads the legs', () => {
    const page = read('./OrderRecord.tsx')
    expect(page).toContain("if (parts.includes('work') || parts.includes('lines') || parts.includes('quality')) flow.actions.onBaskets?.()")
    expect(page).toContain("if (parts.includes('shipments') || parts.includes('order')) flow.rereadLegs()")
    const flow = read('./band/use-order-flow.ts')
    expect(flow).toContain('}, [api, orderId, status, locale, basketsRead, reads.baskets])') // nr-file-acts (D2): + reads.baskets
    // FR-10 (pin moved, R2 #10): the same rule through basketsFailureOf — a failed re-read keeps the board shown for this order.
    expect(flow).toContain('const failure = basketsFailureOf({ shownFor: basketsFor.current, orderId, problem: readProblem(error) })')
    expect(flow).toContain('if (failure.keep) return // owr-gh-s2-order-reads: keep what is shown')
  })

  it('T5: the poll / a reconnect reads the order, Production, legs, baskets, asks, files, requests, changes and readiness', () => {
    const page = read('./OrderRecord.tsx')
    const start = page.indexOf('reconnectRef.current = () => {')
    const body = page.slice(start, page.indexOf('\n  }', start))
    for (const call of ['loadParts(fresh)' /* gh-s1-resync-light: the order read once, its parts when it moved */, 'production.again(PRODUCTION_PARTS)' /* gh-s1-reread */, 'flow.again()' /* gh-s1-reread */, 'flow.rereadLegs()', 'flow.actions.onBaskets?.()', 'floorAsks.again()', 'void asks.again()', 'orderFiles.reload()', "if (tabRef.current === 'changes' || wantsRef.current) readRequests()", 'productionActs.rereadChanges()', 'setReadinessAgain((count) => count + 1)'])
      expect(body, call).toContain(call)
    // a failed re-read keeps what is shown (owr-b-40): the requests, what was asked of the customer, the readiness
    expect(page).toContain('.catch((error: unknown) => setRequests((known) => (known?.value ? known : { value: null, problem: readProblem(error) })))')
    expect(page).toContain('.catch((error: unknown) => setAskedOfCustomer((known) => (known?.value ? known : { value: null, problem: readProblem(error) })))')
    expect(page).toContain('setReadiness((known) => (known?.value ? known : { value: null, problem: readProblem(error) }))')
  })
})
