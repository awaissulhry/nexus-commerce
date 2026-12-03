import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { backPlaceOf } from '../../lib/record-frame/back'
import { portalBackOf } from './back'
import { portalNavFor, portalPlace } from './nav/portal-nav'

/**
 * owr-b-57 (FINISH row 1, part 2; P nav.js:3-6 + ui.js:306-311) — the portal band's Back goes to the portal page the person came from,
 * on every portal page that has a Back (the shell draws it).
 */
const P = '/p/c1'
const nav = portalNavFor({ can: () => true, kinds: ['CUSTOMER'], everyPage: true })
const word = 'Back'
const orders = nav.areas.find((area) => area.id === 'orders')!

describe('owr-b-57: the portal Back', () => {
  it('nothing before, or a page outside this portal → the page\'s own Back', () => {
    const own = { href: `${P}/orders`, label: 'Orders' }
    expect(portalBackOf(own, null, { prefix: P, nav, word })).toEqual(own)
    expect(backPlaceOf(['/p/other/orders', '/w/A/home/today'], { prefix: P, here: `${P}/orders/o1` })).toBeNull()
  })

  it('the page\'s own place (its list) → its own word, with the tab the person was on', () => {
    const place = backPlaceOf([`${P}/orders?chip=late`], { prefix: P, here: `${P}/orders/o1` })
    expect(portalBackOf({ href: `${P}/orders`, label: 'Orders' }, place, { prefix: P, nav, word })).toEqual({ href: `${P}/orders?chip=late`, label: 'Orders' })
  })

  it('Home (the prefix itself) is inside the portal: Back goes Home with the menu\'s word', () => {
    const place = backPlaceOf([P], { prefix: P, here: `${P}/orders/o1` })
    expect(place).toEqual({ href: P, kind: 'page' })
    const home = portalPlace(nav, '/')!
    expect(portalBackOf({ href: `${P}/orders`, label: 'Orders' }, place, { prefix: P, nav, word })).toEqual({ href: P, label: home.item?.href === '/' ? home.item.label : home.area.label })
  })

  it('another menu page → the menu\'s word; a record (another order) → "Back"', () => {
    const fromList = backPlaceOf([`${P}${orders.href}`], { prefix: P, here: `${P}/catalogue/s1` })
    expect(portalBackOf({ href: `${P}/catalogue`, label: 'Catalogue' }, fromList, { prefix: P, nav, word }).href).toBe(`${P}${orders.href}`)
    expect(portalBackOf({ href: `${P}/catalogue`, label: 'Catalogue' }, fromList, { prefix: P, nav, word }).label).not.toBe(word)
    const fromRecord = backPlaceOf([`${P}/orders/o2?tab=files`], { prefix: P, here: `${P}/catalogue/s1` })
    expect(portalBackOf({ href: `${P}/catalogue`, label: 'Catalogue' }, fromRecord, { prefix: P, nav, word })).toEqual({ href: `${P}/orders/o2?tab=files`, label: word })
  })

  it('the shell draws it, and the read belongs to the address it was made for (pins)', () => {
    const shell = readFileSync(new URL('./view/PortalShellView.tsx', import.meta.url), 'utf8')
    expect(shell).toContain("const back = band.back ? portalBackOf(band.back, backPlace, { prefix: model.prefix, nav, word: t('record.frame.back') }) : null")
    expect(shell).toContain('<Link href={back.href} onClick={(event) => follow(event, back.href)}>')
    expect(readFileSync(new URL('../../lib/record-frame/use-back.ts', import.meta.url), 'utf8')).toContain('return read !== null && read.key === key ? read.place : null')
  })
})
