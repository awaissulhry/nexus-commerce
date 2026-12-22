import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../../../lib/floor-words/provider'
import type { FloorLocale } from '../../../lib/i18n/locales'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { canTakeBack } from '../../basket/help/model'
import { helpDoor } from '../../frame/help-door'
import { phoneNavOf, PHONE_PATHS } from '../../frame/phone-nav'
import { PhoneHead } from '../../frame/view/PhoneBars'
import { asksVoice, helpOffer, PICTURES } from './six'
import { SixPictures } from './view/SixPictures'

/**
 * The one door for trouble: the red Help of every page, "Someone is hurt" and six pictures behind it, one press sends, and the way back.
 * Made-up call types of a made-up site.
 */
const type = (code: string) => ({ id: `type-${code}`, code })
/** What a site gets on its first day, in its own order. */
const USUAL = ['SAFETY', 'TEAM_LEADER', 'MACHINE', 'MATERIAL', 'QUALITY', 'MAINTENANCE', 'DAMAGED', 'UNCLEAR', 'PAPER', 'ASK_LOGO', 'ASK_PATCH', 'ASK_TO_PATCH', 'ASK_UNCLEAR', 'ASK_OTHER', 'ASK_ACCESS'].map(type)
const sends = (offer: ReturnType<typeof helpOffer>) => Object.fromEntries(offer.six.map((tile) => [tile.picture, tile.type?.code ?? null]))

const draw = (element: ReturnType<typeof createElement>, locale: FloorLocale = 'en') =>
  renderToStaticMarkup(
    createElement(FloorWordsProvider, {
      locale,
      children: createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, ['floor', 'floor-basket', 'floor-help']), children: element }),
    }),
  )

describe('what each picture sends', () => {
  it('six pictures, always in one order; each sends one call of the site', () => {
    const offer = helpOffer(USUAL, { onBasket: false })
    expect(offer.six.map((tile) => tile.picture)).toEqual([...PICTURES])
    expect(sends(offer)).toEqual({ machine: 'MACHINE', material: 'MATERIAL', piece: 'DAMAGED', design: 'UNCLEAR', leader: 'TEAM_LEADER', other: 'ASK_OTHER' })
    // What asks about one basket's logo, patch or paper stands only where there is a basket; the lock's own ask nowhere.
    expect(offer.more).toEqual([])
  })

  it('on a basket "Design not clear" asks its designer, and the asks about the basket are one row each', () => {
    const offer = helpOffer(USUAL, { onBasket: true })
    expect(sends(offer).design).toBe('ASK_UNCLEAR')
    expect(offer.more.map((entry) => entry.code)).toEqual(['PAPER', 'ASK_LOGO', 'ASK_PATCH', 'ASK_TO_PATCH'])
  })

  it('a call the site switched off has no picture; its own calls are never lost; a machine that can be named needs no call', () => {
    const few = [type('TEAM_LEADER'), type('FORKLIFT')]
    expect(sends(helpOffer(few, { onBasket: false }))).toEqual({ leader: 'TEAM_LEADER' })
    expect(helpOffer(few, { onBasket: false }).more.map((entry) => entry.code)).toEqual(['FORKLIFT'])
    expect(sends(helpOffer(few, { onBasket: false, machines: true }))).toEqual({ machine: null, leader: 'TEAM_LEADER' })
    // Only maintenance: the picture calls it. SAFETY is the red row's, never a second row.
    expect(sends(helpOffer([type('MAINTENANCE'), type('SAFETY')], { onBasket: false }))).toEqual({ machine: 'MAINTENANCE' })
    expect(helpOffer([type('SAFETY')], { onBasket: false }).more).toEqual([])
  })

  it('only "Other" asks for a voice note', () => {
    expect(PICTURES.filter((picture) => asksVoice(picture))).toEqual(['other'])
    expect(asksVoice(null)).toBe(false)
  })
})

describe('the window', () => {
  const offer = helpOffer(USUAL, { onBasket: false })
  const view = (locale: FloorLocale, six = offer.six) => draw(createElement(SixPictures, { six, more: [], stateOf: (id: string) => (id === 'type-MATERIAL' ? 'Seen' : null), onHurt: () => undefined, onPicture: () => undefined, onMore: () => undefined }), locale)

  it('"Someone is hurt" stands before every picture, and also where the site has no calls at all', () => {
    const html = view('en')
    expect(html.indexOf('Someone is hurt')).toBeGreaterThan(-1)
    for (const words of ['Machine is broken', 'Material is missing', 'A piece is bad', 'Design not clear', 'I need my leader', 'Other: say it']) expect(html.indexOf(words), words).toBeGreaterThan(html.indexOf('Someone is hurt'))
    expect(html).toContain('Seen')
    expect(view('en', [])).toContain('Someone is hurt')
  })

  it('speaks Italian, and Urdu with its small English word', () => {
    expect(view('it')).toContain('Qualcuno si è fatto male')
    const urdu = view('ur')
    expect(urdu).toContain('کوئی زخمی ہے')
    expect(urdu).toContain('Someone is hurt')
  })
})

describe('the red Help', () => {
  afterEach(() => helpDoor.stand(() => undefined)())

  it('is in the head of every phone page, for a worker and a leader, with its word, in three languages', () => {
    for (const leader of [false, true])
      for (const path of [...Object.values(PHONE_PATHS), '/floor/basket/B-0405', '/floor/help', '/floor/myday'])
        for (const [locale, word] of [['en', 'Help'], ['it', 'Aiuto'], ['ur', 'مدد']] as const) {
          const html = draw(createElement(PhoneHead, { nav: phoneNavOf({ leader, onChain: false, path, from: null }), department: null, person: 'Omar Example', team: null, locale, onBack: () => undefined, onDepartment: () => undefined, onHelp: () => undefined }), locale)
          const at = html.indexOf('fw-fhead-help')
          expect(at, `${path} ${locale}`).toBeGreaterThan(-1)
          expect(html.slice(at, html.indexOf('</button>', at)), `${path} ${locale}`).toContain(word)
        }
  })

  it('is answered by the page that knows more, and by the page Help when none does; a page that left never answers', () => {
    const opened: string[] = []
    expect(helpDoor.open()).toBe(false)
    const leaveBasket = helpDoor.stand(() => void opened.push('basket'))
    expect(helpDoor.open()).toBe(true)
    // The next page came before the first one left (a client navigation): the first one's end takes nothing away.
    const leaveHelp = helpDoor.stand(() => void opened.push('help'))
    leaveBasket()
    expect(helpDoor.open()).toBe(true)
    leaveHelp()
    expect(helpDoor.open()).toBe(false)
    expect(opened).toEqual(['basket', 'help'])
  })
})

describe('"By mistake"', () => {
  it('one press takes a call back: only from the device that sent it, and only while nobody has seen it', () => {
    expect(canTakeBack({ state: 'SENT', mine: true })).toBe(true)
    expect(canTakeBack({ state: 'SENT', mine: false })).toBe(false)
    expect(canTakeBack({ state: 'SENT' })).toBe(false)
    for (const state of ['SEEN', 'ON_THE_WAY', 'SOLVED', 'CANCELLED']) expect(canTakeBack({ state, mine: true }), state).toBe(false)
  })
})
