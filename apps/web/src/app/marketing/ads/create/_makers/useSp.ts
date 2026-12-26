'use client'

/**
 * What every maker of Sponsored Products does the same way: its form and draft, the market and its money, the start number, the
 * checks of the server, the press and the answer. A maker gives its own form, its stops and its request.
 */
import { useEffect, useMemo, useState } from 'react'
import type { AdsMaker, AdsStartAt } from '@nexus/shared/ads-makers'
import { marketNote, refusals, type PlaceFormPart } from './common'
import { dayFor, madeOf, type LaunchAnswer, type Made, type StartNumber } from './launch'
import type { Stop } from './plans'
import { useChecks, useLaunch, useStartNumber, type LaunchRun } from './useLaunch'
import { useMaker, type MakerForm } from './useMaker'
import { useAmazonMarkets, useFirstMarket, type Markets } from './useMarkets'

export interface SpForm extends PlaceFormPart { bid: string; day: string; startAt: AdsStartAt }
export interface SpMaker<T> {
  m: MakerForm<T>; f: T; set: MakerForm<T>['set']
  markets: Markets; currency: string; place: string; number: StartNumber | null
  /** Everything that holds the start: of the form, and of the server. */
  stops: Stop[]
  checks: ReturnType<typeof useChecks>['checks']; checking: boolean
  run: LaunchRun<LaunchAnswer>; made: Made | null; build: () => void
  changeMarket: (m: string) => void
  note: string | null; clearNote: () => void
  seen: boolean; setSeen: (v: boolean) => void
}
export interface SpOptions<T extends SpForm> {
  maker: AdsMaker
  start: () => T
  about: (f: T) => { title: string; step: string }
  url: string
  body: (f: T) => unknown
  stops: (f: T, currency: string) => Stop[]
  dayCents: (f: T, currency: string) => number
  /** One bid or budget for all of its campaigns. */
  numbers: (f: T, n: { bid?: string; day?: string }) => Partial<T>
  /** Its campaign is there already: there is nothing to ask the shop before the rest of it. */
  begun?: (f: T) => boolean
  /** Its start is only a part of the press: the maker says itself when the draft can go. */
  apart?: boolean
  /** What belongs to the old market beside the products and the portfolio. */
  leaves?: (f: T) => { gone: Array<string | false>; form: Partial<T> }
}

export function useSp<T extends SpForm>(o: SpOptions<T>): SpMaker<T> {
  const m = useMaker<T>(o.maker, o.start, (f) => ({ ...o.about(f), market: f.market || null })), { form: f, set } = m
  const markets = useAmazonMarkets(), currency = markets.currency(f.market), place = f.market ? markets.name(f.market) : 'this market', number = useStartNumber(f.market)
  const [note, setNote] = useState<string | null>(null), [seen, setSeen] = useState(false)
  useFirstMarket(markets, f.market, m.ready, (market) => m.fill({ market } as Partial<T>))
  const { numbers } = o
  // The number of the market fills the fields once. What the person wrote stays, also when they empty a field.
  const [filled, setFilled] = useState('')
  useEffect(() => {
    if (!number || !m.ready || filled === f.market) return
    setFilled(f.market)
    if (!f.bid) m.fill((x) => numbers(x, { bid: number.bid, day: x.day || dayFor(Number(number.bid)) }))
  }, [number, m.ready, m.fill, f.bid, f.market, filled, numbers])

  const own = o.stops(f, currency), body = o.body(f), { checks, checking } = useChecks(own.length || o.begun?.(f) ? null : o.url, body), run = useLaunch(() => undefined), day = o.dayCents(f, currency)
  const { answer, phase } = run, made = useMemo(() => (answer ? madeOf(answer, { name: f.group.trim(), startAt: f.startAt, dayCents: day, currency }) : null), [answer]) // eslint-disable-line react-hooks/exhaustive-deps
  const { done } = m, { apart } = o
  useEffect(() => { if (!apart && phase === 'done' && made?.lines.length && made.lines.every((l) => l.state === 'arrived' || l.state === 'part')) done() }, [apart, phase, made, done])
  return {
    m, f, set, markets, currency, place, number, stops: [...own, ...refusals(checks)], checks, checking, run, made, build: () => run.press(o.url, body), note, clearNote: () => setNote(null), seen, setSeen,
    changeMarket: (market) => {
      const more = o.leaves?.(f)
      setNote(marketNote(place, markets.name(market), [f.products.length > 0 && `${f.products.length} ${f.products.length === 1 ? 'product' : 'products'}`, ...(more?.gone ?? []), !!f.portfolio && 'the portfolio']))
      markets.remember(market)
      set((x) => ({ ...numbers(x, { bid: '', day: '' }), market, products: [], portfolio: '', ...more?.form }) as Partial<T>)
    },
  }
}
