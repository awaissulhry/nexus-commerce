import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { PictureAnswer } from '../../../lib/record-picture/model'
import { withPdfPages } from '../../../lib/record-picture/pdf-pages'
import type { ApiClient } from '../../../lib/api/client'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { DESIGNER_CONTACT_NS } from '../../../lib/designer-contact/model'
import { isPdfFile } from '../../../lib/pdf/file-picture'
import { noToThisPicture } from './next-design'
import { inItsPlace, onlyReplaces } from './replaces'
import { DesignLookWindow, lookHeldKey, type DesignFile, type DesignLookModel } from './view/DesignLookWindow'

vi.mock('../../../lib/window-shell/view/WindowShell', () => ({
  WindowShell: ({ title, subtitle, act, children }: { title: string; subtitle: string; act: { words: string; held: string | null }; children: unknown }) => createElement('section', { 'data-held': act.held ?? '' }, createElement('h2', null, title), createElement('p', null, subtitle), children as never, createElement('button', null, act.words)),
}))

/** The look before a design goes to a customer: which design it is, its picture whatever the file is, and no send of what nobody saw. */
const draw = (design: DesignLookModel['design'], replaces = false, more: Partial<DesignLookModel> = {}): string =>
  renderToString(
    createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [DESIGNER_CONTACT_NS]) }, createElement(DesignLookWindow, { model: { open: true, customer: 'Seed Racing', order: 'SEED-SO-0107', design, busy: false, problem: null, replaces, ...more }, onSend: vi.fn(), onClose: vi.fn(), onOpenFile: vi.fn() })),
  ).replaceAll('<!-- -->', '')

const one = (file: Omit<DesignFile, 'id'>): DesignLookModel['design'] => ({ files: [{ id: file.name, ...file }] })

describe('the look', () => {
  it('names the order and the file, so of several designs it is clear which one; a PDF shows its first page and says how many there are', () => {
    const html = draw(one({ name: 'race-suits-mockup-2.pdf', src: 'data:image/png;base64,AAAA', pages: 3, seen: true }))
    expect(html).toContain('SEED-SO-0107 · race-suits-mockup-2.pdf')
    expect(html).toContain('src="data:image/png;base64,AAAA"')
    expect(html).toContain('Page 1 of 3')
    expect(html).toContain('data-held=""')
  })
  it('an order of several designs goes in one question: every one is shown with its name, and none goes unseen', () => {
    const files = ['suit-21.png', 'suit-7.png'].map((name) => ({ id: name, name, src: `data:${name}`, pages: null, seen: true }))
    const html = draw({ files })
    expect(html).toContain('SEED-SO-0107 · 2 designs')
    expect(html).toContain('gets these 2 designs in one question')
    for (const file of files) expect(html).toContain(`src="${file.src}"`)
    expect(draw({ files: [files[0]!, { ...files[1]!, src: null, seen: false }] })).toContain('data-held="This file has no picture here. Open it first, then send it."')
  })
  it('says that one answer is for all of them, that a design they said yes to is asked again, and how many do not fit', () => {
    const files = ['suit-21.png', 'suit-7.png'].map((name) => ({ id: name, name, src: `data:${name}`, pages: null, seen: true }))
    expect(draw({ files })).toContain('is for all of them')
    expect(draw({ files })).not.toMatch(/said yes to a design|not go/)
    const html = draw({ files }, false, { saidYesOn: '12/12/2026', leftOut: 3 })
    expect(html).toContain('They said yes to a design of this order on 12/12/2026.')
    expect(html).toContain('3 more designs do not go: one question holds 2.')
  })
  it('a file without a picture here is opened first; then it may go', () => {
    expect(draw(one({ name: 'back.ai', src: null, pages: null, seen: false }))).toContain('data-held="This file has no picture here. Open it first, then send it."')
    expect(draw(one({ name: 'back.ai', src: null, pages: null, seen: true }))).toContain('data-held=""')
  })
  it('no file, one still read and one that cannot be read: it does not go, and says why', () => {
    expect((['none', 'reading', 'failed'] as const).map(lookHeldKey)).toEqual(['look.none', 'look.reading', 'look.failed'])
  })
})

describe('the customer said no to this picture', () => {
  it('is said while that no stands: not of a picture before, and not of an answer that the office took back', () => {
    const no = { kind: 'ARTWORK', status: 'REFUSED', createdAt: '2026-11-01T00:00:00Z', answer: { at: '2026-11-02T00:00:00Z' } }
    const said = (extra: object) => noToThisPicture([{ ...no, ...extra }] as never)
    expect([said({}), said({ reversed: null }), said({ pictureBefore: true }), said({ reversed: { at: '2026-11-03T00:00:00Z' } })]).toEqual(['2026-11-02T00:00:00Z', '2026-11-02T00:00:00Z', null, null])
  })
})

describe('a new design in the place of an old one', () => {
  it('is one yes in the same window: it says what happens, and asks no reason', () => {
    const html = draw(one({ name: 'a.pdf', src: 'data:x', pages: 1, seen: true }), true)
    expect(html).toContain('Seed Racing did not answer the last design yet. This one takes its place.')
    expect(html).toContain('Send in its place')
    expect(html).not.toContain('textarea')
    expect(inItsPlace('A newer design takes its place.')).toEqual({ reason: 'A newer design takes its place.', codes: ['REPLACES_WAITING'] })
  })
  it('only when nothing else stands in the way', () => {
    expect([onlyReplaces([{ code: 'REPLACES_WAITING' }]), onlyReplaces([{ code: 'REPLACES_WAITING' }, { code: 'ORDER_NO_PRICE' }]), onlyReplaces([]), onlyReplaces(null)]).toEqual([true, false, false, false])
  })
})

describe('the desk’s pictures of designs that are PDFs', () => {
  const answer = (id: string, fileId: string | null, contentType: string | null, small: PictureAnswer['small'] = null): PictureAnswer => ({ id, styleId: 's', styleCode: 'S', styleName: 'Suit', styleCount: 1, fileId, contentType, small })
  const photo = answer('o1', 'f1', 'image/jpeg', { url: '/small', expiresAt: '2026-12-22T10:00:00.000Z' })
  it('draws the first page once per file; a photo and an order without a file stay as they are', async () => {
    const drawn = vi.fn(async (fileId: string) => `data:${fileId}`)
    const read = withPdfPages({} as ApiClient, async () => [photo, answer('o2', 'f2', 'application/pdf'), answer('o3', 'f2', 'application/pdf'), answer('o4', null, null)], drawn)
    const [one, two, three, four] = await read('order', ['o1', 'o2', 'o3', 'o4'])
    expect(one).toEqual(photo)
    expect([two!.small?.url, three!.small?.url]).toEqual(['data:f2', 'data:f2'])
    expect(four!.small).toBeNull()
    await read('order', ['o2'])
    expect(drawn).toHaveBeenCalledTimes(1)
  })
  it('a PDF that does not open keeps the placeholder and is asked again next time', async () => {
    const drawn = vi.fn<(fileId: string) => Promise<string>>().mockRejectedValueOnce(new Error('broken')).mockResolvedValue('data:ok')
    const read = withPdfPages({} as ApiClient, async () => [answer('o2', 'f2', 'application/pdf')], drawn)
    expect((await read('order', ['o2']))[0]!.small).toBeNull()
    expect((await read('order', ['o2']))[0]!.small?.url).toBe('data:ok')
  })
  it('tells a PDF by its type, or by its name when the type says nothing', () => {
    expect([isPdfFile({ contentType: 'application/pdf' }), isPdfFile({ contentType: 'application/octet-stream', originalName: 'A.PDF' }), isPdfFile({ contentType: 'image/png', originalName: 'a.png' })]).toEqual([true, true, false])
  })
})
