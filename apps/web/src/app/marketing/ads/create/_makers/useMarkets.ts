'use client'

/** The markets a maker can build in, each with why not, and the one it begins with. */
import { useEffect, useMemo, useRef } from 'react'
import { useSearchParams } from 'next/navigation'
import { useWhere } from '../../_frame'
import { MARKET_NAME } from '../../_shell/adsMarkets'
import { useAdsMarketplace } from '../../_shell/MarketplaceContext'
import { currencyOf } from '../../rules-automation/bid/_shared/format'
import type { MarketOption } from './parts'

export interface Markets {
  state: 'reading' | 'ready' | 'notRead'
  options: MarketOption[]
  /** Its money: of the account when Nexus knows it, else of the country. */
  currency: (m: string) => string
  name: (m: string) => string
  /** The person changed the market by hand: the next maker begins there. */
  remember: (m: string) => void
  /** Where a new form begins: the address, the one market of "Where", the last one used. '' when nothing is possible. */
  first: string
}
export function useAmazonMarkets(): Markets {
  const ctx = useAdsMarketplace(), where = useWhere(), asked = (useSearchParams().get('market') ?? '').toUpperCase()
  const one = where.choice.markets?.length === 1 ? where.choice.markets[0]!.toUpperCase() : ''
  const can = (m: string) => ctx.launchable.includes(m)
  return {
    state: !ctx.ready ? 'reading' : ctx.error ? 'notRead' : 'ready',
    options: useMemo(() => ctx.markets.map((m) => ({ code: m.code, name: MARKET_NAME[m.code] ?? m.code, why: m.launchable ? null : m.whyNot ?? 'Nexus may not write there', short: m.whyNotShort ?? (m.readable ? 'only read' : 'not possible') })), [ctx.markets]),
    currency: (m) => ctx.currencyOf(m) ?? currencyOf(m), name: (m) => MARKET_NAME[m] ?? m, remember: ctx.setMarket,
    first: !ctx.ready ? '' : can(asked) ? asked : can(one) ? one : ctx.market,
  }
}

/** A new form takes its market once the markets are known. A draft has its own, and a market that was closed since is taken out. */
export function useFirstMarket(m: Markets, value: string, ready: boolean, set: (code: string) => void): void {
  const did = useRef(false)
  useEffect(() => {
    if (did.current || !ready || m.state !== 'ready') return
    did.current = true
    if (!value || !m.options.some((o) => o.code === value && !o.why)) set(value ? '' : m.first)
  }, [m, value, ready, set])
}
