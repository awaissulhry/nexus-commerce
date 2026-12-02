import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement, type ComponentType } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../../../lib/api/errors'
import { renderView, textOf } from '../../../../../lib/record-thread/parts/testing'
import type { PictureView, StylePicturesView } from './api'
import { designScreen } from './fixtures'
import { detailsToSend, galleryProblem, sideKey, sideTakenFrom } from './gallery-model'

/**
 * owr-s4-32 (21A, LF2/OWNER-YES.md addendum 2026-12-02 10:32) — the side a picture shows, set in Gallery › Picture details: the choice
 * and its words, the picture that loses the mark (one FRONT and one BACK per colourway and revision, as the API moves it), the card's
 * tag, Details… on a released picture (only the side live), and the priced refusal in words.
 */

// The DS Modal draws in a portal in the browser; on the server render of a test it is drawn in place (as approve-ask.vitest does).
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Modal = ({ open, title, children, footer }: { open: boolean; title?: unknown; children?: unknown; footer?: unknown }) =>
    open ? createElement('section', { role: 'dialog' }, createElement('h2', null, title as never), children as never, footer as never) : null
  return { ...actual, Modal }
})

type Model = (typeof designScreen.cases)[number]['model']
const caseOf = (id: string) => designScreen.cases.find((entry) => entry.id === id)!
const html = (id: string, locale: 'en' | 'it' = 'en') => renderView(designScreen.view as ComponentType<{ model: Model }>, caseOf(id).model, locale)
const ready = (): StylePicturesView => {
  const part = caseOf('owner').model.gallery!.part
  if (part.status !== 'ready') throw new Error('not ready')
  return part.value
}
const byCaption = (view: StylePicturesView, caption: string): PictureView => view.pictures.find((picture) => picture.caption === caption)!
/** The radio group a field draws (the DS SegmentedControl), by its label. */
const group = (markup: string, label: string): string => {
  const at = markup.indexOf(`aria-label="${label}"`)
  expect(at, label).toBeGreaterThan(-1)
  return markup.slice(markup.indexOf('>', at) + 1, markup.indexOf('</div>', at))
}

describe('the side a picture shows (owr-s4-32, 21A)', () => {
  it('names the picture that loses the mark: the same side, colourway and revision only; none when nothing moves', () => {
    const view = ready()
    const front = byCaption(view, 'Davanti')
    const black = byCaption(view, 'Nero, davanti')
    const page = byCaption(view, 'Collo e polsi')
    // The black photo marked Front for its colourway: the product's own Front (no colourway) keeps its mark.
    expect(sideTakenFrom(view, black, { view: 'FRONT', colourwayId: black.colourway!.id, revisionId: null })).toBeNull()
    // Moved to "no colourway in particular" and marked Front: the product's Front loses it.
    expect(sideTakenFrom(view, black, { view: 'FRONT', colourwayId: null, revisionId: null })?.id).toBe(front.id)
    // Another revision is another slot; a Detail and no side take nothing.
    expect(sideTakenFrom(view, page, { view: 'FRONT', colourwayId: null, revisionId: page.revision!.id })).toBeNull()
    expect(sideTakenFrom(view, black, { view: 'DETAIL', colourwayId: null, revisionId: null })).toBeNull()
    expect(sideTakenFrom(view, black, { view: null, colourwayId: null, revisionId: null })).toBeNull()
    // The front itself, unchanged: nothing moves.
    expect(sideTakenFrom(view, front, { view: 'FRONT', colourwayId: null, revisionId: null })).toBeNull()
    expect(sideKey(front)).toBe('gallery.side.FRONT')
    expect(sideKey(black)).toBeNull()
  })

  it('Picture details: the side choice with who shows it, in English and Italian', () => {
    const en = html('edit-side')
    const side = group(en, 'Side it shows')
    expect(textOf(side)).toBe('None Front Back Detail')
    // The picture's own side is the one chosen (the front flat: Front), and only it.
    expect([...side.matchAll(/aria-checked="true"[^>]*>([^<]+)</g)].map((match) => match[1])).toEqual(['Front'])
    expect(textOf(en)).toContain('Shown as the front on the floor’s basket, its printed card, the order’s pictures and the product sheet')
    expect(textOf(en)).not.toContain('gallery.')
    const it = html('edit-side', 'it')
    expect(textOf(group(it, 'Lato mostrato'))).toBe('Nessuno Davanti Dietro Dettaglio')
    expect(textOf(it)).toContain('Mostrata come davanti sul cesto in reparto')
    // A picture with no side: "None" and its words.
    const none = html('edit')
    expect(textOf(none)).toContain('Not marked: no basket, printed card or order shows it as the front or the back.')
    expect([...group(none, 'Side it shows').matchAll(/aria-checked="true"[^>]*>([^<]+)</g)].map((match) => match[1])).toEqual(['None'])
  })

  it('Details… on a released revision’s picture: said, only the side live (what it is, caption, colourway and revision held)', () => {
    const markup = html('edit-frozen')
    expect(textOf(markup)).toContain('Revision 2 is released: only the side changes here.')
    expect(group(markup, 'Side it shows')).not.toContain('disabled')
    expect(group(markup, 'What it is')).toContain('disabled')
    expect(markup).toMatch(/<input[^>]*disabled/)
    expect(markup).toMatch(/<select[^>]*disabled/)
  })

  it('the card and the viewer tag the side; the menu opens Details… on a released picture with its reason', () => {
    expect(textOf(html('owner'))).toMatch(/Main picture Sketch Front/)
    expect(textOf(html('owner'))).toContain('Sketch Back')
    expect(textOf(html('viewer', 'it'))).not.toContain('gallery.side')
    const source = readFileSync(join(__dirname, 'view/GallerySection.tsx'), 'utf8')
    expect(source).toContain("{ id: 'edit', label: t('gallery.menu.edit'), disabled: !!why, description: why ?? (picture.frozen ? t('gallery.menu.editFrozen'")
    // Remove stays held on a released picture.
    expect(source).toContain("{ id: 'remove', label: t('gallery.menu.remove'), tone: 'danger', disabled: !!why || !!frozenWhy")
  })

  it('Save sends every field with the side; on a released revision’s picture the side alone', () => {
    const held = { kind: 'PHOTO' as const, caption: 'Nero, davanti', revisionId: null, colourwayId: 'c-black', view: 'FRONT' as const }
    expect(detailsToSend({ frozen: null }, held)).toEqual({ kind: 'PHOTO', caption: 'Nero, davanti', revisionId: null, colourwayId: 'c-black', view: 'FRONT' })
    expect(detailsToSend({ frozen: 'frozen' }, held)).toEqual({ view: 'FRONT' })
    expect(detailsToSend({ frozen: 'frozen' }, { ...held, view: null })).toEqual({ view: null })
    // The dialog's Save and its ⌘ Enter send exactly this.
    const source = readFileSync(join(__dirname, 'view/GallerySection.tsx'), 'utf8')
    expect(source).toContain('const save = () => actions?.onSave?.(picture.id, detailsToSend(picture, { kind, caption: typed.caption, revisionId, colourwayId, view: side }))')
    expect(source).toContain('<Button size="sm" variant="primary" heldReason={held} onClick={save}>')
  })

  it('a priced file refused as the front or the back says why in our words; other refusals keep theirs', () => {
    const priced = new ApiError('invalid', 400, 'validation_failed', 'The picture is not valid.', null, [{ path: 'body/view', message: 'The file x carries prices' }])
    expect(galleryProblem(priced)).toBe('gallery.problem.pricedSide')
    expect(galleryProblem(new ApiError('invalid', 400, 'validation_failed', 'The picture is not valid.', null, [{ path: 'body/caption', message: 'x' }]))).toBe('gallery.problem.invalid')
    expect(textOf(html('refused-priced'))).toContain('This picture’s file carries prices: it is never the front or the back, because the floor sees those.')
  })
})
