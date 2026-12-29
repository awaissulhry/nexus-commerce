import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_TIME_ZONE } from '../../../../lib/i18n/clock'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { canOf, PREFIX } from '../../../_shared/buying/fixtures'
import { EXPECTED, typedDraft } from '../demo/fixtures'
import type { ReceiveModel } from '../model'
import { ReceiveView } from './view/ReceiveView'
import buying from '../../../../../messages/en/buying.json'

vi.mock('next/navigation', async (original) => ({ ...(await original<object>()), usePathname: () => '/w/DEMO/warehouse/receipts/new', useRouter: () => ({ push: () => undefined }) }))

/** What went wrong with a receipt is said under the button that was pressed. Beside the form it stood below the edge of the screen: the press seemed to do nothing. */

const problem = { key: 'problem.offline' }
const draw = (over: Partial<ReceiveModel>) => {
  const model = { prefix: PREFIX, can: canOf('warehouse'), orders: { status: 'ready', value: EXPECTED }, draft: typedDraft('typed'), posting: false, problem: null, result: null, timeZone: DEFAULT_TIME_ZONE, ...over } as ReceiveModel
  return renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['buying']), children: createElement(ReceiveView, { model }) }))
}

describe('the page that receives goods says what went wrong where it is seen', () => {
  it('between the button and the first field, and it comes into sight by itself', () => {
    const html = draw({ problem })
    const at = html.indexOf(buying.problem.offline)
    expect(at).toBeGreaterThan(html.indexOf(buying.rc.receive.post))
    expect(at).toBeLessThan(html.indexOf(buying.rc.receive.ddtNumber))
    expect(html.slice(0, at)).toContain('fw-into-view')
    expect(html.split(buying.problem.offline)).toHaveLength(2)
    expect(draw({})).not.toContain('fw-into-view')
  })

  it('also with no form: an order with nothing left to receive says so above the list of orders', () => {
    expect(draw({ draft: null, problem: { key: 'rc.receive.nothingOpen' } })).toContain(buying.rc.receive.nothingOpen)
  })
})
