import type { ReactNode } from 'react'
import type { PortalBand } from '../../shell/frame'

/**
 * The frame's band of the customer's Home (owb-po-lm1; the prototype's `portalApp()` band "Good morning, Bianca"): the greeting with
 * the person's first name and New order (on a phone it is a tab of the bar below) — no "Updated" pill, no ⋯ item (the statement of account is
 * the Documents page's button, E-mail settings the person menu's). The ⋯ itself is
 * the frame's (it always holds "Ask a question"). One builder for the live page and its design cases.
 */

type Translate = (key: string, params?: Readonly<Record<string, string | number>>) => string

/** Morning until noon, afternoon until six, evening after (the hour in the site's zone). */
export function greetingKeyOf(hour: number): 'band.morning' | 'band.afternoon' | 'band.evening' {
  if (hour < 12) return 'band.morning'
  return hour < 18 ? 'band.afternoon' : 'band.evening'
}

/** The hour (0–23) of an instant in a time zone (the site's: Europe/Rome by default). */
export function hourIn(at: Date, timeZone: string): number {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone }).format(at))
  return Number.isFinite(hour) ? hour % 24 : at.getUTCHours()
}

export function homeBandOf(input: {
  t: Translate
  /** The person's first name. */
  name: string
  /** The hour now in the site's zone (0–23). */
  hour: number
  /** `g o` opens Orders (the page is built and theirs). */
  ordersKey: boolean
  /** New order, for who may start one; null or absent: no button. */
  newOrder?: { readonly href: string; readonly icon: ReactNode } | null
}): PortalBand {
  const { t } = input
  return {
    title: t(greetingKeyOf(input.hour), { name: input.name }),
    status: null,
    actions: input.newOrder ? [{ id: 'new-order', label: t('work.newOrder'), href: input.newOrder.href, icon: input.newOrder.icon, variant: 'primary', size: 'lg', phone: 'none' }] : [],
    more: [],
    keys: [...(input.ordersKey ? [{ keys: ['g', 'o'], words: t('keys.goOrders') }] : []), { keys: ['J', 'K'], words: t('keys.nextApproval') }],
  }
}
