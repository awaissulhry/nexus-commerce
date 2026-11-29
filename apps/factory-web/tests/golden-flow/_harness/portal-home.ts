import type { Locator, Page } from '@playwright/test'
import { words } from './words'

const HOME = words('portal-customer-home')
const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * owb-po-f4b: the customer's Home has no page title of its own any more (owb-po-lm1, the prototype's band "Good morning, Bianca"): its
 * heading is the band's greeting with the person's first name — morning, afternoon or evening by the hour in the site's zone (home/band.ts
 * `greetingKeyOf`). Any of the three, with any name.
 */
export const HOME_GREETING = new RegExp(
  `^(?:${(['band.morning', 'band.afternoon', 'band.evening'] as const)
    .map((key) => HOME(key, { name: '§' }).split('§').map(escape).join('.+'))
    .join('|')})$`,
)

/** The portal Home's heading: the band's greeting. */
export const homeHeading = (page: Page): Locator => page.getByRole('heading', { name: HOME_GREETING })
