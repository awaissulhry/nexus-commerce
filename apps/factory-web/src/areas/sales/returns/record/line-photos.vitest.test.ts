import { createElement, type ComponentType } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderView, textOf } from '../../../../lib/record-thread/parts/testing'
import { DdtFields } from '../view/DdtFields'
import { ReturnsMessages } from '../view/parts'
import { changedByOthers } from '../view-model'
import { designScreen } from './fixtures'
import { customersFirst, PhotosView } from './LinePhotos'

vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))
vi.stubGlobal('document', { body: null, activeElement: null })

/** The return's page in the office: the customer's photos where somebody says yes or no, no button for nothing, nothing red before anybody typed. */

type Line = Record<string, unknown> & { id: string }
type Model = { model: { rma: { lines: Line[]; version: number } } & Record<string, unknown> }
const view = designScreen.view as ComponentType<{ model: unknown }>
const modelOf = (id: string) => designScreen.cases.find((item) => item.id === id)!.model as unknown as Model
const withPhotos = (id: string) => {
  const model = modelOf(id)
  const photosOf = (line: Line | null) => createElement('i', null, line ? `[photos of ${line.id}]` : '[photos of all]')
  return { ...model, model: { ...model.model, photosOf, rma: { ...model.model.rma, lines: model.model.rma.lines.map((line, at) => ({ ...line, photos: at === 0 ? 2 : 0, reasonNote: at === 0 ? 'The zip is torn.' : null })) } } }
}
const Words = ({ model }: { model: unknown }) => createElement(ReturnsMessages, null, model as never)
const PHOTOS = [{ id: 'p1', url: 'https://made-up.example/1.jpg' }, { id: 'p2', url: null }]

describe('the photos of each garment', () => {
  it('stand on the lines before the yes, on the inspection, and in the window of the grades; only where a line has some', () => {
    for (const id of ['rma-asked', 'rma-inspection', 'rma-grade']) {
      const model = withPhotos(id)
      const text = textOf(renderView(view, model, 'en'))
      expect(text, id).toContain(`[photos of ${model.model.rma.lines[0]!.id}]`)
      for (const line of model.model.rma.lines.slice(1)) expect(text, id).not.toContain(`[photos of ${line.id}]`)
    }
    const asked = textOf(renderView(view, withPhotos('rma-asked'), 'en'))
    expect(asked).toContain('[photos of all]')
    expect(asked).toContain('“The zip is torn.”')
  })
  it('each is a button that says what it shows; one without a small picture has its number; none: nothing', () => {
    const draw = (props: object, locale: 'en' | 'it' = 'en') => renderView(Words, createElement(PhotosView, { photos: PHOTOS, what: 'Demo jacket', ...props }), locale)
    const html = draw({})
    expect(html).toContain('aria-label="Photo 1 of 2: Demo jacket. Show it large"')
    expect(html).toContain('https://made-up.example/1.jpg')
    expect(textOf(html)).toContain('Photo 2')
    expect(draw({}, 'it')).toContain('Foto 1 di 2: Demo jacket. Ingrandisci')
    expect(textOf(draw({ photos: [] })).trim()).toBe('')
    expect(textOf(draw({ photos: [], failed: true }))).toContain('The photos could not be read.')
    expect(textOf(draw({ photos: [], failed: true, whole: true }))).toContain('The photos of the whole return could not be read.')
  })
  it('each says whose it is: the customer’s first, then ours, with the day; who sent it is in its name', () => {
    const from = (side: 'CUSTOMER' | 'FACTORY', name: string, at: string) => ({ side, name, at })
    const photos = customersFirst([{ id: 'mailed', url: null, from: { ...from('FACTORY', 'Made-up Seller', '2026-12-21T10:00:00.000Z'), beforeGoods: true } }, { id: 'dock', url: null, from: from('FACTORY', '', '2026-12-23T10:00:00.000Z') }, { id: 'theirs', url: null, from: from('CUSTOMER', 'Made-up Person', '2026-12-20T10:00:00.000Z') }])
    expect(photos.map((photo) => photo.id)).toEqual(['theirs', 'mailed', 'dock'])
    const html = renderView(Words, createElement(PhotosView, { photos, what: 'Demo jacket' }), 'en')
    expect(html).toMatch(/Photo 1 of 3: Demo jacket · The customer’s, 20\/12\/2026 · Made-up Person/)
    expect(textOf(html)).toMatch(/The customer’s, 20\/12\/2026.*Added by us, before it came, 21\/12\/2026.*Ours, 23\/12\/2026/s)
    expect(textOf(renderView(Words, createElement(PhotosView, { photos, what: 'Demo jacket' }), 'it'))).toContain('Nostra, ')
  })
})

describe('the page says only what is true', () => {
  it('no button with a 0: grading goes when everything is graded, deciding when everything is decided', () => {
    const inspection = modelOf('rma-inspection')
    const lines = (change: object) => textOf(renderView(view, { ...inspection, model: { ...inspection.model, decisions: {}, rma: { ...inspection.model.rma, lines: inspection.model.rma.lines.map((line) => ({ ...line, receivedQuantity: 1, ...change })) } } }, 'en'))
    const open = lines({ grade: null, disposition: null })
    expect(open).toMatch(/Grade \d+ line/)
    expect(open).toContain('Decide')
    expect(open).not.toMatch(/(Grade|Decide) 0 line/)
    const graded = lines({ grade: 'LIKE_NEW', disposition: null })
    expect(graded).not.toMatch(/Grade \d+ line/)
    expect(graded).toContain('What we do with it')
    expect(textOf(renderView(view, modelOf('rma-decided'), 'en'))).not.toMatch(/(Grade|Decide) \d+ line/)
    expect(textOf(renderView(view, modelOf('rma-inspection'), 'en'))).not.toContain('Disposition')
  })
  it('the paper of the goods that go back: nothing is red and nothing warns before anybody typed; what else is wrong is said', () => {
    const draft = { transportBy: 'CARRIER', carrier: '', packages: '1', weight: '', appearance: '', freight: '', remarks: '' }
    const preview = (paths: string[]) => ({ expectedNumber: '7/2026', draft: { lines: [] }, problems: paths.map((path) => ({ path, message: 'x' })) })
    const draw = (paths: string[]) => renderView(Words, createElement(DdtFields, { draft, preview: preview(paths), previewing: false, onDraft: () => undefined } as never), 'en')
    const fresh = draw(['body/carrier', 'body/grossWeight'])
    expect(textOf(fresh)).toContain('7/2026')
    expect(fresh).not.toContain('aria-invalid="true"')
    expect(textOf(fresh)).not.toContain('the DDT')
    expect(textOf(draw(['body/carrier', 'body/destination']))).toContain('1 thing stops the DDT')
  })
  it('“Someone changed it”: never for one’s own press, whose news comes into the next window; always for a colleague’s', async () => {
    const world = { server: 4, page: 4, busy: false }
    const news = () => changedByOthers({ busy: () => world.busy, page: () => ({ version: world.page }), read: async () => ({ version: world.server }) })
    // One's own press: it runs (nothing is said), the page reads what it made, the next window opens, and only then the news of it comes.
    world.busy = true
    world.server = 5
    expect(await news()).toBe(false)
    world.busy = false
    world.page = 5
    expect(await news()).toBe(false)
    // A colleague's.
    world.server = 6
    expect(await news()).toBe(true)
    // The news was asked about, and meanwhile one pressed: the answer of the press says it.
    expect(await changedByOthers({ busy: () => world.busy, page: () => ({ version: 5 }), read: async () => ((world.busy = true), { version: 6 }) })).toBe(false)
    world.busy = false
    expect(await changedByOthers({ busy: () => false, page: () => ({ version: 5 }), read: () => Promise.reject(new Error('no network')) })).toBe(false)
  })
})
