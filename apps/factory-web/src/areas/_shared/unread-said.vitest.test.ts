import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../lib/api/client'
import { ApiError } from '../../lib/api/errors'
import { orWithout } from '../../lib/api/unread'
import { LOCALES, type Locale } from '../../lib/i18n/locales'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { certificateFacts } from '../compliance/missing/certificate-facts'
import { designScreen as missing } from '../compliance/missing/fixtures'
import { designScreen as attendance } from '../people/attendance/fixtures'
import { designScreen as scrap } from '../production/scrap/fixtures'
import { designScreen as complaint } from '../quality/complaints/record/fixtures'
import { designScreen as complaints } from '../quality/complaints/fixtures'
import { designScreen as repair } from '../sales/returns/record/fixtures'
import { designScreen as returns } from '../sales/returns/fixtures'
import { designScreen as approvals } from '../../record-panels/approvals/fixtures'
import { designScreen as claim } from '../../links/claim/fixtures'

/** The windows draw where they stand: on the server their own way out of the page draws nothing. */
const inPlace = vi.hoisted(() => async () => {
  const { createElement: e } = await import('react')
  return ({ open, ...parts }: Record<string, unknown>) => (open === false ? null : e('div', { role: 'dialog' }, ...['title', 'subtitle', 'meta', 'actions', 'children', 'footer'].map((name) => e('div', { key: name }, parts[name] as never))))
})
vi.mock('@nexus/ui/components', async (original) => ({ ...(await original<object>()), Modal: await inPlace() }))
vi.mock('@nexus/ui/patterns', async (original) => ({ ...(await original<object>()), DetailModal: await inPlace() }))

/**
 * What could not be read is said, with "Try again", and never shown as the quiet answer it looks like: no photos, nothing waits, no files. Each part
 * is drawn from its own design case, once as it is and once unread.
 */
const forbidden = () => new ApiError('forbidden', 403, 'forbidden', '')
const away = () => new ApiError('unavailable', 503, 'unavailable', '')

describe('a question beside the main one', () => {
  it('"you may not see this" leaves it out; any other failure stays a failure', async () => {
    expect(await orWithout(Promise.resolve([1]), [])).toEqual([1])
    expect(await orWithout(Promise.reject(forbidden()), [])).toEqual([])
    await expect(orWithout(Promise.reject(away()), [])).rejects.toMatchObject({ kind: 'unavailable' })
    await expect(orWithout(Promise.reject(new Error('no network')), [])).rejects.toThrow('no network')
  })

  it('a new certificate: without the bodies or the register nothing opens; what the person may not see is left to them', async () => {
    const api = (fails: RegExp | null, with_: () => unknown) =>
      ({ get: vi.fn((url: string) => (fails?.test(url) ? Promise.reject(with_()) : Promise.resolve({ bodies: [{ id: 'b' }], certificates: [{ id: 'c' }], id: 's' }))) }) as unknown as ApiClient
    expect(await certificateFacts(api(null, away), 's')).toMatchObject({ bodies: [{ id: 'b' }], register: [{ id: 'c' }] })
    for (const part of [/bodies/, /certificates/]) {
      expect(await certificateFacts(api(part, away), 's')).toBe('UNREAD')
      expect(await certificateFacts(api(part, forbidden), 's')).not.toBe('UNREAD')
    }
  })
})

interface Screen {
  readonly view: unknown
  readonly cases: readonly { readonly id: string; readonly model: unknown }[]
}
/** `over` on every object of the model that has the key `at`. */
const patched = (value: unknown, at: string, over: object): unknown =>
  Array.isArray(value) ? value.map((entry) => patched(entry, at, over)) : value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype ? { ...Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, patched(inner, at, over)])), ...(at in value ? over : {}) } : value
const drawn = (screen: Screen, id: string, locale: Locale, change: (model: unknown) => unknown): string => {
  const item = screen.cases.find((entry) => entry.id === id)
  if (!item) throw new Error(`no design case ${id}`)
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'certificates', 'ds-words', 'compliance-missing']) }, createElement(screen.view as ComponentType<{ model: unknown }>, { model: change(item.model) })))
}

const PHOTOS = { en: 'The photos could not be read. There may be some.', it: 'Non è stato possibile leggere le foto. Potrebbero essercene.' }
const PARTS: readonly { readonly name: string; readonly screen: Screen; readonly id: string; readonly at: string; readonly unread: object; readonly says: Record<'en' | 'it', string>; /** What it must not look like. */ readonly never?: string }[] = [
  { name: 'the window of a new certificate', screen: missing, id: missing.cases[0]!.id, at: 'dialogBusy', unread: { certificateUnread: true }, says: { en: 'The notified bodies or the certificates could not be read. The window did not open.', it: 'Non è stato possibile leggere gli organismi notificati o i certificati.' } },
  { name: 'the photos of a complaint', screen: complaint, id: 'new', at: 'photos', unread: { photos: [], photosUnread: true }, says: PHOTOS, never: 'No photos.' },
  { name: 'the photos beside the triage', screen: complaints, id: 'triage', at: 'photos', unread: { photos: [], photosUnread: true }, says: PHOTOS, never: 'No photos.' },
  { name: 'the photos of a repair', screen: repair, id: 'repair-intake', at: 'photos', unread: { photos: [], photosUnread: true }, says: PHOTOS, never: 'No photos yet.' },
  { name: 'the files a partner is asked about', screen: approvals, id: 'ask', at: 'files', unread: { filesUnread: true }, says: { en: 'The files could not be read.', it: 'Non è stato possibile leggere i file.' } },
  { name: 'the requests to make fewer pieces', screen: scrap, id: 'all', at: 'reductions', unread: { reductions: [], reductionsUnread: true }, says: { en: 'The requests to make fewer pieces could not be read.', it: 'Non è stato possibile leggere le richieste di fare meno capi.' } },
  { name: 'one such request, opened', screen: scrap, id: 'item-approve', at: 'reductions', unread: { reductions: [], reductionsUnread: true }, says: { en: 'What waits for a decision could not be read.', it: 'Non è stato possibile leggere cosa aspetta una decisione.' }, never: 'Nothing waits for a decision' },
  { name: 'the garment of a new repair', screen: returns, id: 'new-repair', at: 'previewing', unread: { preview: null, previewing: false, previewUnread: true }, says: { en: 'This garment could not be looked up.', it: 'Non è stato possibile cercare questo capo.' } },
  { name: 'the corrections of a closed day', screen: attendance, id: 'day-closed', at: 'corrections', unread: { corrections: null, correctionsUnread: true }, says: { en: 'The corrections of this day could not be read.', it: 'Non è stato possibile leggere le correzioni di questo giorno.' } },
  { name: 'the repair on a customer’s link', screen: claim, id: 'start', at: 'draft', unread: { repairUnread: true }, says: { en: 'We could not read whether a repair can be asked for here.', it: 'Non è stato possibile leggere se qui si può chiedere una riparazione.' } },
]

describe.each(PARTS)('$name', ({ screen, id, at, unread, says, never }) => {
  it('unread: said in both languages with "Try again", never as if there were none', () => {
    for (const locale of LOCALES) {
      const asIs = drawn(screen, id, locale, (model) => model)
      const now = drawn(screen, id, locale, (model) => patched(model, at, unread))
      expect(asIs).not.toContain(says[locale])
      expect(now).toContain(says[locale])
      expect(now).toContain(locale === 'it' ? 'Riprova' : 'Try again')
      if (locale === 'en' && never) expect(now).not.toContain(never)
    }
  })
})
