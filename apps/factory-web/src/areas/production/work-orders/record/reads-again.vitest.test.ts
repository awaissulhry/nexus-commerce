import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * A scan, a scrap, a recut or minutes off the standard are no new version of a work order, and the page reads the work order again at each of them. A part
 * that read itself again only with a new version kept its old figures: they read themselves with every read of the work order now.
 */
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('the parts of a work order follow each read of it', () => {
  it('the cost, the minutes off the standard, the recuts and the cut orders: by the work order itself, never by its version', () => {
    const labour = source('../labour/use-labour.ts')
    expect(labour).toContain('}, [asks, read, workOrder])')
    expect(labour).toContain('}, [asksOff, readOff, workOrder])')
    expect(source('../cutting/use-cut-parts.ts')).toContain('}, [asks, readRecuts, readOrders, workOrder])')
    for (const path of ['../labour/use-labour.ts', '../cutting/use-cut-parts.ts']) expect(source(path)).not.toContain('workOrder?.version')
  })

  it('the page gives them the work order it holds: a new object at each drawing would ask without end', () => {
    const page = source('./WorkOrderRecord.tsx')
    expect(page).toContain("useLabourCost(api, workOrderId, tab === 'labour', session.permissions, workOrder.status === 'ready' ? workOrder.value : null)")
    expect(page).toContain("const value = workOrder.status === 'ready' ? workOrder.value : null")
    expect(page).toContain("useCutParts(api, value, session.permissions, tab === 'cutting'")
  })

  it('an operation that a colleague added shows in the list of the added ones', () => {
    expect(source('../extra/use-extra.ts')).toContain('}, [released, read, operations])')
  })

  it('the gates read again keep what they say, so what stands under the card never goes away for it', () => {
    const gates = source('./gates/use-gates.ts')
    expect(gates).toContain('value: shownFor.current === orderIds ? now.value : null')
    expect(gates).not.toContain('setPart({ value: null, problem: null })')
  })
})

describe('two lines from the floor hear the floor', () => {
  it('"From the floor" of an order and what the team leaders ask: again on its news and after a break; a read that did not come leaves what is shown', () => {
    const floor = source('../../baskets/parts/FromTheFloorPart.tsx')
    expect(floor).toContain("change.type === 'production.basket_late_changed' && again()")
    expect(floor).toContain("setState((now) => (now === 'ready' ? now : 'failed'))")
    const asks = source('../../baskets/parts/TeamAsksPart.tsx')
    expect(asks).toContain("change.type.startsWith('help_call.') && again()")
    expect(asks).toContain("now.state === 'ready' ? now : { state: 'failed' }")
    for (const part of [floor, asks]) {
      expect(part).toContain('onReconnect: load })')
      expect(part).toContain('mine === turn.current')
    }
  })
})
