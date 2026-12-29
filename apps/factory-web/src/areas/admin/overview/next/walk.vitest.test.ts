import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import type { Point, PointId, PointState, ReadyLists } from '../model'
import { NextLine } from './view/NextLine'
import { forgetPoint, isHere, keepPoint, keptPoint, nextAfter } from './walk'

/** From a point that is done to the next one, without the way back to the list. Every name is made up. */
const point = (id: PointId, state: PointState, href?: string): Point => ({ id, state, detail: { key: 'detail.checking' }, ...(href ? { action: { label: 'open', href } } : {}) })
const at = (id: PointId, href = '/here') => ({ id, href })
const lists = (order: Point[], floor: Point[] = [], road: Point[] = [], aside: Point[] = []): ReadyLists => ({ road, order, floor, aside, later: [point('einvoice', 'waiting')] })

describe('the next point', () => {
  it('is said only when this one is done: the first after it that is not, then from the start; what waits for another point is passed over', () => {
    const order = [point('company', 'open', '/c'), point('product', 'done'), point('price', 'blocked'), point('customer', 'open', '/k')]
    expect(nextAfter(lists(order), at('product'))).toEqual({ kind: 'point', id: 'customer', href: '/k' })
    expect(nextAfter(lists(order), at('customer'))).toBeNull()
    expect(nextAfter(lists([point('company', 'open', '/c'), point('product', 'done')], [point('team', 'done')]), at('team'))).toEqual({ kind: 'point', id: 'company', href: '/c' })
  })

  it('leads to the list where the next one is answered there, and says when nothing is left; what is done at going live never stands in the way', () => {
    expect(nextAfter(lists([point('site', 'done'), point('numbers', 'open')]), at('site'))).toEqual({ kind: 'list' })
    expect(nextAfter(lists([point('site', 'done'), point('packages', 'off')], [point('team', 'done')]), at('team'))).toEqual({ kind: 'all', later: 0 })
    // What stands on Later is not asked, and it is not called done.
    expect(nextAfter(lists([point('site', 'done')], [], [], [point('mail', 'open', '/m')]), at('site'))).toEqual({ kind: 'all', later: 1 })
    // Not read (no network): nothing is said.
    expect(nextAfter(lists([point('site', 'failed')]), at('site'))).toBeNull()
    expect(nextAfter(lists([]), at('site'))).toBeNull()
  })

  it('a second thing to look at of the same point leads there; the same page, or a point that is only begun, says nothing', () => {
    const sizes = (href: string): Point => ({ ...point('sizes', 'open'), action: { label: 'look', href } })
    expect(nextAfter(lists([sizes('/sizes/2'), point('product', 'open', '/p')]), at('sizes', '/sizes/1'))).toEqual({ kind: 'more', id: 'sizes', href: '/sizes/2', press: 'look' })
    expect(nextAfter(lists([sizes('/sizes/1')]), at('sizes', '/sizes/1'))).toBeNull()
    expect(nextAfter(lists([point('price', 'waiting', '/price-lists')]), at('price', '/price-lists?new=1'))).toBeNull()
  })

  it('goes the short road first, and asks for the certificate of the product that was just made', () => {
    const road = (product: Point) => [point('site', 'done'), point('fill', 'done'), product, point('firstOrder', 'open', '/o'), point('print', 'blocked')]
    const others = [point('company', 'open', '/c')]
    expect(nextAfter(lists(others, [], road(point('product', 'done'))), at('product'))).toEqual({ kind: 'point', id: 'firstOrder', href: '/o' })
    // Done beside the road: the road goes on.
    expect(nextAfter(lists([point('price', 'done'), ...others], [], road(point('product', 'done'))), at('price'))).toEqual({ kind: 'point', id: 'firstOrder', href: '/o' })
    const jacket: Point = { ...point('product', 'open'), action: { label: 'certificate', href: '/cert' } }
    expect(nextAfter(lists(others, [], road(jacket)), at('product'))).toEqual({ kind: 'more', id: 'product', href: '/cert', press: 'certificate' })
    // The order was taken first: what comes next is the certificate, not "a first product", which is there.
    const ordered = road(jacket).map((each) => (each.id === 'firstOrder' ? point('firstOrder', 'done') : each))
    expect(nextAfter(lists(others, [], ordered), at('firstOrder'))).toEqual({ kind: 'point', id: 'product', href: '/cert', press: 'certificate' })
    // Printed: what else a factory needs is next.
    expect(nextAfter(lists(others, [], road(point('product', 'done')).map((each) => ({ ...each, state: 'done' as const }))), at('print'))).toEqual({ kind: 'point', id: 'company', href: '/c' })
  })

  it('after the first print the basket waits for hands: the person, then the tablet, then the team, before the papers of the company', () => {
    const road = ['site', 'fill', 'product', 'firstOrder', 'print'].map((id) => point(id as PointId, 'done'))
    const order = [point('company', 'open', '/c')]
    const floor = (people: PointState, device: PointState, team: PointState) => [point('places', 'open', '/pl'), point('device', device, '/d'), point('people', people, '/w'), point('team', team, '/t')]
    const after = (id: PointId, ...states: [PointState, PointState, PointState]) => nextAfter(lists(order, floor(...states), road), at(id))
    expect(after('print', 'open', 'open', 'open')).toMatchObject({ id: 'people', href: '/w' })
    expect(after('people', 'done', 'open', 'open')).toMatchObject({ id: 'device' })
    expect(after('device', 'done', 'done', 'open')).toMatchObject({ id: 'team' })
    // Somebody can work now: the rest in its order.
    expect(after('team', 'done', 'done', 'done')).toMatchObject({ id: 'company' })
    // Who may not give a badge is led to what they can do; before the print the road goes first.
    expect(nextAfter(lists(order, [point('people', 'open')], road), at('print'))).toMatchObject({ id: 'company' })
    expect(nextAfter(lists([point('price', 'done'), ...order], floor('open', 'open', 'open'), [point('site', 'done'), point('print', 'open', '/pr')]), at('price'))).toMatchObject({ id: 'print' })
  })

  it('on the page of the new order itself no line leads to it; another part of the same page is another place', () => {
    const order = { id: 'firstOrder' as const, href: '/w/A/sales/orders/new?draft=o1&tab=lines' }
    expect(isHere(order, { pathname: '/w/A/sales/orders/new', search: '' })).toBe(true)
    expect(isHere(order, { pathname: '/w/A/sales/orders/new', search: '?draft=o1&tab=addresses' })).toBe(true)
    expect(isHere(order, { pathname: '/w/A/products/styles/s1', search: '' })).toBe(false)
    const certificate = { id: 'product' as const, href: '/w/A/products/styles/s1?tab=compliance#pd' }
    expect(isHere(certificate, { pathname: '/w/A/products/styles/s1', search: '' })).toBe(false)
    expect(isHere(certificate, { pathname: '/w/A/products/styles/s1', search: '?tab=compliance' })).toBe(true)
  })

  it('is kept for this company in this tab, and forgotten; a memory that is not there breaks nothing', () => {
    const kept = new Map<string, string>()
    const memory = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) }
    keepPoint(memory, '/w/A', at('price'))
    expect([keptPoint(memory, '/w/A'), keptPoint(memory, '/w/B')]).toEqual([at('price'), null])
    forgetPoint(memory)
    expect(keptPoint(memory, '/w/A')).toBeNull()
    keepPoint(null, '/w/A', at('price'))
    forgetPoint(null)
    expect(keptPoint(null, '/w/A')).toBeNull()
    keepPoint({ ...memory, setItem: () => { throw new Error('full') } }, '/w/A', at('price'))
  })

  it('stands in one line, in both languages', () => {
    const draw = (locale: 'en' | 'it', next: Parameters<typeof NextLine>[0]['next']) =>
      renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['factory-setup']) }, createElement(NextLine, { done: 'product', next, listHref: '/w/A/admin' }))).replace(/<!-- -->/g, '')
    const en = draw('en', { kind: 'point', id: 'price', href: '/w/A/sales/price-lists?price=1' })
    for (const words of ['A first product: done', 'Next: A price', 'href="/w/A/sales/price-lists?price=1"', 'aria-label="Close this line"']) expect(en).toContain(words)
    const certificate = draw('en', { kind: 'point', id: 'product', href: '/cert', press: 'certificate' })
    expect(certificate).toContain('Add the certificate…')
    expect(certificate).not.toContain('Next: ')
    expect(draw('it', { kind: 'list' })).toContain('href="/w/A/admin"')
    // On the phone it stands over the bottom bar.
    expect(readFileSync(new URL('./view/next.css', import.meta.url), 'utf8')).toContain('bottom: calc(var(--fw-foot-bar, 0px) + var(--nds-space-12) + env(safe-area-inset-bottom))')
    expect(draw('en', { kind: 'all', later: 0 })).toContain('Every point is done')
    expect(draw('en', { kind: 'all', later: 2 })).toContain('What is left stands on Later: 2 points')
    const wait = renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['factory-setup']) }, createElement(NextLine, { done: 'product', next: { kind: 'point', id: 'mail', href: '/m' }, listHref: '/w/A/admin', onLater: () => undefined }))).replace(/<!-- -->/g, '')
    expect(wait).toMatch(/>Later<span class="nds-vh"> Your mail address/)
    expect(en).not.toContain('>Later<')
    const more = draw('en', { kind: 'more', id: 'product', href: '/cert', press: 'certificate' })
    for (const words of ['A first product: it is made. Before its first print the law wants its certificate', 'Add the certificate…']) expect(more).toContain(words)
  })
})
