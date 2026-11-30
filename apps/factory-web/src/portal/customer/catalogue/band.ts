import type { ReactNode } from 'react'
import type { PortalBand } from '../../shell/frame'
import type { OrderingWords } from '../neworder/words'

/**
 * The frame's band of the Catalogue (design portal.customer.catalogue h): the primary "Start an order" (opens the draft; held with the
 * reason for a person who may not order), and the frame's own Ask a question. The line sheet download is Later (no line sheets yet).
 * One builder for the live page and its design cases.
 * owr-s4-6b (P8, prototype portal.js:160 `btn({ act:'modal', arg:'pnew', label:'A new design…', icon:'plus', kind:'primary' })`): with
 * `onStart` the primary opens the page's own "A new design" window (no address); the page's keys no longer name `/` (the page has no
 * search of its own: the frame's search answers it).
 * owr-s4-11 (look SP-5 / W67, prototype prodCatalogue's head): no "Updated hh:mm" pill (the design's head is "Products" and its big
 * primary alone); `startSize` 'lg' = the design's big band button.
 * owr-s4-19 (A13): no "J K" key — it walked the style window, which went (a card opens the product page).
 */
export function catalogueBandOf(input: {
  words: OrderingWords
  start: string
  startHeld: string | null
  labels?: { title: string; start: string }
  /** owr-s4-6b: the primary opens this (the "A new design" window) instead of going to `start`. */
  onStart?: () => void
  /** owr-s4-6b: the primary's icon, before its words (the design's plus). */
  startIcon?: ReactNode
  /** owr-s4-11: the primary's band size (`lg`: the design's big band button); absent: the band's `sm`. */
  startSize?: 'lg'
}): PortalBand {
  const { t } = input.words
  const door = input.startHeld ? {} : input.onStart ? { onClick: input.onStart } : { href: input.start }
  return {
    // owb-pd-lm8 (look match A8, prototype prodCatalogue): "Products" and "A new design…" (the page's own words when it passes them).
    title: input.labels?.title ?? t('catalogue.title'),
    status: null,
    actions: [{ id: 'start', label: input.labels?.start ?? t('catalogue.start'), variant: 'primary', heldReason: input.startHeld, ...(input.startIcon ? { icon: input.startIcon } : {}), ...(input.startSize ? { size: input.startSize } : {}), ...door }],
    more: [],
    keys: [
      { keys: ['↵'], words: t('keys.openStyle') },
      { keys: ['Esc'], words: t('keys.close') },
    ],
  }
}
