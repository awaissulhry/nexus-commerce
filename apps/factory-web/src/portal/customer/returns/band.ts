import { createElement } from 'react'
import { Plus } from 'lucide-react'
import type { MenuItemDef } from '@nexus/ui/components'
import { returnsWordsFor } from '../../../lib/returns-grid/words'
import type { PortalBand, PortalBandAction } from '../../shell/frame'
import type { ComplaintRecord, ReturnRecord } from './api'
import { caseHref, offersCancel, stateTone, stateWords, threadTypeOf, type RecordTab } from './model'
import type { ReturnWords } from './words'

/**
 * The frame's band of each Returns & claims page (design portal.customer.returns h, rec "Return"): one builder per page,
 * used by the live page and its design cases alike. At most two actions, the primary last; the ⋯ items (the frame ends
 * them with "Ask a question"); the record's link tabs.
 */

/** One of the list band's ⋯ items: its words, why it waits (held: it says so) and what it opens. */
export interface ListAct {
  readonly label: string
  readonly held: string | null
  readonly onOpen: () => void
}

export function listBandOf(input: {
  words: ReturnWords
  asOf: string | null
  /** Why "New return or claim" waits (words), or null. */
  startHeld: string | null
  onStart?: () => void
  /** s4 (N28): "Ask for a repair or alteration" (./repair/RepairAsk). */
  repair: ListAct
  /** B-W2b-357 (design h.more "Report a safety incident"; closed until the privacy notice). */
  safety: ListAct
}): PortalBand {
  const { t, locale, time } = input.words
  const sheet = returnsWordsFor(locale, 'outside') // s4 (N28): the new window's one name, as the sheet says it
  const more = (id: string, act: ListAct): MenuItemDef => ({ id, label: act.label, disabled: act.held !== null, ...(act.held ? { description: act.held } : {}), onSelect: () => act.onOpen() })
  return {
    title: t('list.title'),
    status: input.asOf ? { label: t('band.updated', { time: time(input.asOf) }), tone: 'neutral' } : null,
    actions: [{ id: 'start', label: sheet('head.new'), variant: 'primary', size: 'lg', phone: 'band', icon: createElement(Plus, { size: 16, 'aria-hidden': true }), heldReason: input.startHeld, onClick: () => input.onStart?.() }],
    more: [more('repair', input.repair), more('safety', input.safety)],
    keys: [
      { keys: ['c'], words: sheet('keys.new') },
      { keys: ['↵'], words: t('keys.open') },
    ],
  }
}

export interface ReturnBandFacts {
  /** Why "Add photos" waits (a key of the catalogue), or null. */
  photosHeld: string | null
  /** Why "Cancel this request…" waits (a key), or null. */
  cancelHeld: string | null
  /** The return instructions can be printed (tab:return-label). */
  labelHref: string | null
  /** The credit notes' PDFs (tab:credit-note). */
  creditNotes: readonly { id: string; label: string }[]
}

/** A return takes photos until we decided (design rec Request "Add photos or information while not yet decided"). */
const TAKES_PHOTOS = ['REQUESTED', 'AUTHORISED', 'RECEIVED']

/**
 * The band's references: their own first (our number is the title already). On a phone the band holds the title only —
 * the frame's RefPair would wrap letter by letter beside it; their reference stays on the Request tab and in the list.
 */
const refsOf = (yourRef: string | null, narrow: boolean) => (narrow || !yourRef ? null : { theirs: yourRef, ours: null })

const tabsOf = (words: ReturnWords, prefix: string, type: 'RETURN' | 'COMPLAINT', id: string, tab: RecordTab, photos: number) => ({
  label: words.t('tabs.label'),
  active: tab,
  items: [
    { id: 'request', label: words.t('tabs.request'), href: caseHref(prefix, type, id, 'request'), ...(photos > 0 ? { count: photos } : {}) },
    { id: 'status', label: words.t('tabs.status'), href: caseHref(prefix, type, id, 'status') },
    // B-TH-275: no Messages tab — the case's conversation docks beside both tabs.
  ],
})

export function returnBandOf(input: {
  words: ReturnWords
  record: ReturnRecord
  tab: RecordTab
  prefix: string
  facts: ReturnBandFacts
  /** A phone-width screen (the DS's one breakpoint). */
  narrow?: boolean
  onPhotos?: () => void
  onCancel?: () => void
  onCreditNote?: (id: string) => void
}): PortalBand {
  const { t, locale } = input.words
  const { record, facts } = input
  const photos = record.request.photos.length + record.request.lines.reduce((sum, line) => sum + line.photos.length, 0)
  // The return label is the customer's move once we approved (primary); Add photos while we have not decided.
  const actions: PortalBandAction[] = [
    ...(TAKES_PHOTOS.includes(record.status) && offersPhotos(facts.photosHeld)
      ? [{ id: 'photos', label: t('band.photos'), variant: facts.labelHref ? ('secondary' as const) : ('primary' as const), heldReason: facts.photosHeld ? t(facts.photosHeld) : null, onClick: () => input.onPhotos?.() }]
      : []),
    ...(facts.labelHref ? [{ id: 'label', label: t('band.label'), variant: 'primary' as const, onClick: () => window.open(facts.labelHref!, '_blank', 'noopener') }] : []),
  ]
  const more: MenuItemDef[] = [
    ...(facts.labelHref ? [{ id: 'label-tab', label: t('band.labelTab'), href: facts.labelHref, target: '_blank' as const }] : []),
    ...facts.creditNotes.map((note) => ({ id: `credit-${note.id}`, label: t('band.creditNote', { number: note.label }), onSelect: () => input.onCreditNote?.(note.id) })),
    ...(offersCancel(record) ? [{ id: 'cancel', label: t('band.cancel'), tone: 'danger' as const, disabled: facts.cancelHeld !== null, description: facts.cancelHeld ? t(facts.cancelHeld) : undefined, onSelect: () => input.onCancel?.() }] : []),
  ]
  return {
    title: t('record.titleReturn', { number: record.number }),
    back: { href: `${input.prefix}/returns`, label: t('list.title') },
    refs: refsOf(record.yourRef, input.narrow ?? false),
    status: { label: stateWords(t, locale, 'RETURN', record.state, record.words), tone: stateTone('RETURN', record.state) },
    actions,
    more,
    tabs: tabsOf(input.words, input.prefix, 'RETURN', record.id, input.tab, photos),
    ask: { type: threadTypeOf('RETURN'), id: record.id, label: record.number },
    keys: [
      { keys: ['←', '→'], words: t('keys.tabs') },
      { keys: ['Esc'], words: t('keys.close') },
    ],
  }
}

/** Who may never add a photo here is not shown the button (on a phone it filled the foot of the page); beside the photos it stands with its reason. */
const offersPhotos = (held: string | null): boolean => held !== 'held.mayUpload'

export function complaintBandOf(input: { words: ReturnWords; record: ComplaintRecord; tab: RecordTab; prefix: string; photosHeld: string | null; narrow?: boolean; onPhotos?: () => void }): PortalBand {
  const { t, locale } = input.words
  const { record } = input
  const open = record.status === 'NEW' || record.status === 'TRIAGED' || record.status === 'INVESTIGATING'
  return {
    title: t('record.titleComplaint', { number: record.number }),
    back: { href: `${input.prefix}/returns`, label: t('list.title') },
    refs: refsOf(record.yourRef, input.narrow ?? false),
    status: { label: stateWords(t, locale, 'COMPLAINT', record.state, record.words), tone: stateTone('COMPLAINT', record.state) },
    actions: open && offersPhotos(input.photosHeld) ? [{ id: 'photos', label: t('band.photos'), variant: 'primary', heldReason: input.photosHeld ? t(input.photosHeld) : null, onClick: () => input.onPhotos?.() }] : [],
    more: [],
    tabs: tabsOf(input.words, input.prefix, 'COMPLAINT', record.id, input.tab, record.request.photos.length),
    ask: { type: threadTypeOf('COMPLAINT'), id: record.id, label: record.number },
    keys: [
      { keys: ['←', '→'], words: t('keys.tabs') },
      { keys: ['Esc'], words: t('keys.close') },
    ],
  }
}
