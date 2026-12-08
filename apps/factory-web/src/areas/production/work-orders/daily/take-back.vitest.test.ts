import { readFileSync } from 'node:fs'
import { Trash2 } from 'lucide-react'
import { createElement, type ComponentType } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../../../lib/api/client'
import { ApiError } from '../../../../lib/api/errors' // gh-s4 (glitch hunt WO-5b)
import { leftKeys, renderView, textOf } from '../../../../lib/record-thread/parts/testing'
import { windowIconOf } from '../../../../lib/window-shell/window-icons'
import { designScreen as cuttingScreen } from '../cutting/fixtures'
import { reverseFinished } from './api'
import { FINISHED_REPORTS } from './demo/fixtures'
import { overReservedSizes, TAKE_BACK_REASON_MAX, TAKE_BACK_REASON_MIN, takeBackGoHeld, takeBackHeld, takeBackLines, takeBackOffered, takeBackRefusal, takeBackRefused } from './model'

/**
 * owr-s4-ns-s9 (no-stops S9; lead 43 wave 1): "Take back…" a report to finished goods. The route was ready
 * (POST /production/work-orders/:id/finished/:reportId/reverse, production.finish; completion.pg) but no page called it, while the
 * Report window promised "A report can be taken back later". Now each report still in stock offers Take back… on Finished to stock,
 * a window asks why (3–500 characters, the route's rule) and says what goes back per size.
 */

// The DS Modal draws only after it mounts in a browser: here a plain section, so a dialog's words are read on the server too (as the
// other dialog tests do).
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Modal = ({ open, title, children, footer }: { open: boolean; title?: unknown; children?: unknown; footer?: unknown }) => (open ? createElement('section', { role: 'dialog', 'data-modal': '' }, createElement('h2', null, title as never), children as never, footer as never) : null)
  return { ...actual, Modal }
})

const [open, taken] = FINISHED_REPORTS.reports as [(typeof FINISHED_REPORTS.reports)[number], (typeof FINISHED_REPORTS.reports)[number]]

describe('owr-s4-ns-s9 — who is offered Take back…, and when it waits', () => {
  it('offers it on a report still in stock only', () => {
    expect(takeBackOffered(open)).toBe(true)
    expect(takeBackOffered(taken)).toBe(false)
    expect(takeBackOffered({ reversed: null, open: 0 })).toBe(false) // quality took every garment of it out already
  })

  it('holds the row’s button without production.finish, and while a write runs', () => {
    expect(takeBackHeld({ finish: false }, false)).toEqual({ key: 'finished.takeBack.held.noRight' })
    expect(takeBackHeld({ finish: true }, true)).toEqual({ key: 'held.busy' })
    expect(takeBackHeld({ finish: true }, false)).toBeNull()
  })

  it('holds the window’s Take back until why is said in 3 characters or more (trimmed), as the route asks', () => {
    expect(TAKE_BACK_REASON_MIN).toBe(3)
    expect(TAKE_BACK_REASON_MAX).toBe(500)
    expect(takeBackGoHeld('', false)).toEqual({ key: 'finished.takeBack.held.reason' })
    expect(takeBackGoHeld('  ab  ', false)).toEqual({ key: 'finished.takeBack.held.reason' })
    expect(takeBackGoHeld('abc', false)).toBeNull()
    expect(takeBackGoHeld('Counted twice', true)).toEqual({ key: 'held.busy' })
  })
})

describe('owr-s4-ns-s9 — what goes back, and what the answer asks a person to look at', () => {
  it('lists per size the receipts not taken back yet', () => {
    expect(takeBackLines(open)).toEqual([
      { label: open.cells![0]!.label, quantity: 2 },
      { label: open.cells![1]!.label, quantity: 1 },
    ])
    expect(takeBackLines(taken)).toEqual([])
    expect(takeBackLines({ cells: undefined })).toEqual([])
  })

  it('names the sizes left with more reserved than in stock by the report’s own words', () => {
    expect(overReservedSizes(open, [{ itemId: open.cells![1]!.itemId }])).toEqual([open.cells![1]!.label])
    expect(overReservedSizes(open, [])).toEqual([])
    expect(overReservedSizes(null, [{ itemId: 'x' }])).toEqual([])
  })

  it('says its own refusal for a conflict or a refused value; any other failure keeps the common words', () => {
    expect(takeBackRefused({ kind: 'conflict' })).toBe(true)
    expect(takeBackRefused({ kind: 'invalid' })).toBe(true)
    expect(takeBackRefused({ kind: 'network' })).toBe(false)
    expect(takeBackRefused(new Error('x'))).toBe(false)
  })

  it('sends the reason to the report’s own reverse route', async () => {
    const post = vi.fn().mockResolvedValue({ reversed: { reportId: open.id, moveIds: [], pieces: 3 }, overReserved: [], finished: FINISHED_REPORTS })
    await reverseFinished({ post } as unknown as ApiClient, 'wo/1', open.id, 'Counted twice', 'key-1')
    expect(post).toHaveBeenCalledWith(`/production/work-orders/wo%2F1/finished/${open.id}/reverse`, expect.objectContaining({ body: { reason: 'Counted twice' }, idempotencyKey: 'key-1' }))
  })
})

// ---- the design cases, drawn ----------------------------------------------------------------------------------------------------

const view = cuttingScreen.view as ComponentType<{ model: unknown }>
function draw(id: string, locale: 'en' | 'it' = 'en'): string {
  const item = cuttingScreen.cases.find((entry) => entry.id === id)
  if (!item) throw new Error(`no case ${id}`)
  return renderView(view, item.model, locale)
}
const count = (text: string, words: string) => text.split(words).length - 1
const TAKE_BACK_CASES = cuttingScreen.cases.filter((item) => item.id.startsWith('w2a-take') || item.id.startsWith('w2a-taken')).map((item) => item.id)

describe('owr-s4-ns-s9 — the screens', () => {
  it('draws its 6 cases in both languages with no key left on screen', () => {
    expect(TAKE_BACK_CASES).toHaveLength(8)
    for (const id of TAKE_BACK_CASES) for (const locale of ['en', 'it'] as const) expect(leftKeys(draw(id, locale), ['finished', 'finish', 'notice', 'held', 'problem']), `${id} (${locale})`).toEqual([])
  })

  it('Finished to stock: Take back… on the report still in stock only; the one taken back says why', () => {
    const text = textOf(draw('w2a-take-back'))
    expect(count(text, 'Take back…')).toBe(1)
    expect(text).toContain('Taken back Counted twice at the table')
    expect(count(textOf(draw('w2a-take-back', 'it')), 'Storna…')).toBe(1)
  })

  it('the window: what goes back per size, why, and Take back 3 garments', () => {
    const html = draw('w2a-take-back-dialog')
    const text = textOf(html)
    expect(html).toContain('role="dialog"')
    expect(text).toContain('Take back the report of')
    expect(text).toContain('3 garments of this report are still in PF-01')
    expect(text).toContain(`${open.cells![0]!.label} 2`)
    expect(text).toContain(`${open.cells![1]!.label} 1`)
    expect(html).toContain('A size 52 was reported twice')
    expect(text).toContain('Take back 3 garments')
  })

  it('held without why; refused inside the window with why kept; a team leader’s button held', () => {
    expect(draw('w2a-take-back-held')).toContain('aria-description="Say why, in 3 characters or more."')
    const refused = draw('w2a-take-back-refused')
    expect(textOf(refused)).toContain('Not taken back: its garments are no longer all in the place it put them (shipped or moved)')
    expect(refused).toContain('A size 52 was reported twice')
    expect(draw('w2a-take-back-no-right')).toContain('aria-description="Taking a report back needs the production finish role."')
  })

  it('the warning after it names the size now reserved beyond its stock', () => {
    expect(textOf(draw('w2a-taken-back-reserved'))).toContain(`More is now reserved than in stock for ${open.cells![0]!.label}`)
  })
})

// gh-s4 (glitch hunt WO-1, WO-4): a report whose garments a shipment took out of finished goods said "N still in stock" and offered
// Take back… — the route then took back other garments of the SKU lying in the place. Now it says what left, and is held.
describe('gh-s4 — a report a shipment took garments of', () => {
  it('holds Take back… once any of its garments left with a shipment, after the right', () => {
    expect(takeBackHeld({ finish: true }, false, { left: 1 })).toEqual({ key: 'finished.takeBack.held.left', params: { count: 1 } })
    expect(takeBackHeld({ finish: false }, false, { left: 1 })).toEqual({ key: 'finished.takeBack.held.noRight' })
    expect(takeBackHeld({ finish: true }, true, { left: 0 })).toEqual({ key: 'held.busy' })
    expect(takeBackHeld({ finish: true }, false, {})).toBeNull()
  })

  it('WO-5, WO-5b: a CLOSED work order holds Take back… with its door; a CANCELLED one is never held (it warns instead)', () => {
    expect(takeBackHeld({ finish: true }, false, { left: 0 }, 'CLOSED')).toEqual({ key: 'finished.takeBack.held.closed' })
    expect(takeBackHeld({ finish: true }, false, { left: 0 }, 'CANCELLED')).toBeNull()
    expect(takeBackHeld({ finish: false }, false, { left: 0 }, 'CLOSED')).toEqual({ key: 'finished.takeBack.held.noRight' })
    expect(takeBackHeld({ finish: true }, false, { left: 0 }, 'COMPLETED')).toBeNull()
  })

  it('the row says what is still in stock and what left with a shipment; its Take back… says why it waits', () => {
    const html = draw('w2a-take-back-shipped')
    const text = textOf(html)
    expect(text).toContain('2 still in stock')
    expect(text).toContain('1 left with a shipment')
    expect(html).toContain('1 garment of this report left finished goods with a shipment: a report is taken back whole, so it stays.')
    expect(textOf(draw('w2a-take-back-shipped', 'it'))).toContain('1 uscito con una spedizione')
  })
})

// gh-s4 (glitch hunt WO-5b; lead 43: a stop names its way forward, never a dead stop).
describe('gh-s4 — a closed or cancelled work order’s take back', () => {
  it('CLOSED: the hold and the API refusal say the same words, and they name the door (Reopen… on the closed band)', () => {
    const api = readFileSync(new URL('../../../../../../factory-api/src/modules/production/completion/finished.ts', import.meta.url), 'utf8')
    const words = /export const CLOSED_TAKE_BACK = '([^']+)'/.exec(api)?.[1]
    expect(words).toBe('This work order is closed: reopen it first (Reopen… on the band under its tabs), then take the report back.')
    const en = JSON.parse(readFileSync(new URL('../../../../../messages/en/production-work-orders.json', import.meta.url), 'utf8')) as { finished: { takeBack: { held: { closed: string } } } }
    const it = JSON.parse(readFileSync(new URL('../../../../../messages/it/production-work-orders.json', import.meta.url), 'utf8')) as { finished: { takeBack: { held: { closed: string } } } }
    expect(en.finished.takeBack.held.closed).toBe(words)
    expect(it.finished.takeBack.held.closed).toContain('Riapri…')
    const close = JSON.parse(readFileSync(new URL('../../../../../messages/en/costing-close.json', import.meta.url), 'utf8')) as { reopen: { open: string } }
    expect(words).toContain(close.reopen.open)
  })

  it('a work order closed meanwhile: the refusal names the door; another refusal keeps the window’s words', () => {
    const apiError = (status: number, path: string) => new ApiError('conflict', status, 'conflict', 'Refused.', null, [{ path, message: 'Refused.' }])
    expect(takeBackRefusal(apiError(409, 'refusal/WORK_ORDER_CLOSED'))).toEqual({ key: 'finished.takeBack.held.closed' })
    expect(takeBackRefusal(apiError(409, 'body/reason'))).toEqual({ key: 'finished.takeBack.refused' })
    expect(takeBackRefusal(new Error('network'))).toBeNull()
  })

  it('CANCELLED: the window warns that nothing can be reported from it again, and its button says "anyway" — in both languages', () => {
    const en = textOf(draw('w2a-take-back-cancelled'))
    expect(en).toContain('This work order is cancelled: what you take back can never be reported from it again.')
    expect(en).toContain('Take back 3 garments anyway')
    const it = textOf(draw('w2a-take-back-cancelled', 'it'))
    expect(it).toContain('Questo ordine di lavoro è annullato')
    expect(it).toContain('Storna comunque 3 capi')
    expect(textOf(draw('w2a-take-back-dialog'))).not.toContain('anyway')
  })
})

describe('owr-s4-ns-s9b — the wave 1 look’s two fixes', () => {
  it('the window names its own tile (Undo2, slate); its title alone draws no bin either — a take back deletes nothing', () => {
    // owr-s4-ns-take (pin moved, END RUN 24): the bin row reads "take … out / off / down" since then, so neither language's title
    // gives the bin any more; the window still names its tile, the button's own Undo2.
    expect(windowIconOf('Take back the report of 05/12/2026').icon).not.toBe(Trash2)
    expect(windowIconOf('Storna il carico del 05/12/2026').icon).not.toBe(Trash2)
    const source = readFileSync(new URL('./view/DailyDialogs.tsx', import.meta.url), 'utf8')
    const dialog = source.slice(source.indexOf('function TakeBackDialog'), source.indexOf('// ---- Reserve leather'))
    const modal = dialog.slice(dialog.indexOf('<Modal'), dialog.indexOf('title=', dialog.indexOf('<Modal')))
    expect(modal).toContain('icon={Undo2}')
    expect(dialog).not.toMatch(/tone=\{?['"]red/)
  })

  it('a long reason under "Taken back" keeps its whole words on hover', () => {
    expect(draw('w2a-take-back')).toContain('title="Counted twice at the table"')
  })
})
