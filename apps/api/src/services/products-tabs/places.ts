/** The places where this business sells: a connected account and a market that is on. A place with three languages is three columns of texts. */
import prisma from '../../db.js'
import { connectionLabel } from '../connection-label.js'
import { languageName } from '../content/content-ai.js'
import { marketLanguages } from '../pim/market-languages.js'

export type TextKind = 'title' | 'bullets' | 'text' | 'words'
export const TEXT_KINDS: readonly TextKind[] = ['title', 'bullets', 'text', 'words']
/** The field of the content store behind each kind. */
export const FIELD_OF: Record<TextKind, 'title' | 'bulletPoints' | 'description' | 'keywords'> = { title: 'title', bullets: 'bulletPoints', text: 'description', words: 'keywords' }

/**
 * What a channel takes, and the most it takes. eBay and Shopify have no bullets and no search words of their own; Etsy calls
 * them tags (13, 20 letters each). Amazon counts search words in bytes.
 */
export const LIMITS: Record<string, Partial<Record<TextKind, { max: number; unit: 'letters' | 'bytes' | 'tags' }>>> = {
  AMAZON: { title: { max: 200, unit: 'letters' }, bullets: { max: 1000, unit: 'letters' }, text: { max: 2000, unit: 'letters' }, words: { max: 249, unit: 'bytes' } },
  EBAY: { title: { max: 80, unit: 'letters' }, text: { max: 4000, unit: 'letters' } },
  SHOPIFY: { title: { max: 255, unit: 'letters' }, text: { max: 5000, unit: 'letters' } },
  ETSY: { title: { max: 140, unit: 'letters' }, text: { max: 5000, unit: 'letters' }, words: { max: 13, unit: 'tags' } },
}
export const kindsOf = (channel: string): TextKind[] => TEXT_KINDS.filter((k) => LIMITS[channel]?.[k])

/** `account` is the shop's own name there. `main`: the first account of the channel, the only one that most pages look at. */
export interface Spot { key: string; channel: string; market: string; name: string; currency: string; accountId: string; account: string; main: boolean; languages: string[] }
export interface Place extends Omit<Spot, 'languages'> { /** `AMAZON:IT:it` */ language: string; languageName: string; kinds: TextKind[] }

const ORDER = ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY']
const HOME = ['IT', 'DE', 'FR', 'ES', 'UK']
const rank = (list: readonly string[], value: string) => { const i = list.indexOf(value); return i < 0 ? list.length : i }

/** One place for each market, on the first account of its channel; with `everyAccount` also one for each other account (`EBAY:IT@<account>`). */
export async function readSpots(everyAccount = false): Promise<Spot[]> {
  const [markets, accounts] = await Promise.all([
    prisma.marketplace.findMany({ where: { isActive: true, channel: { in: ORDER } }, select: { channel: true, code: true, name: true, currency: true, languages: true, language: true, isParticipating: true } }),
    prisma.channelConnection.findMany({ where: { isActive: true }, select: { id: true, channelType: true, isPrimary: true, accountLabel: true, displayName: true, ebayStoreName: true, ebaySignInName: true, externalAccountId: true }, orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }] }),
  ])
  return markets.flatMap((m): Spot[] => {
    const mine = accounts.filter((a) => a.channelType === m.channel)
    // Amazon says itself in which countries this account may sell.
    if (!mine.length || (m.channel === 'AMAZON' && !m.isParticipating)) return []
    let languages: string[]
    try { languages = marketLanguages(m.channel, m.code, [m]) } catch { return [] }
    return (everyAccount ? mine : mine.slice(0, 1)).map((account, i) => ({ key: `${m.channel}:${m.code}${i ? `@${account.id}` : ''}`, channel: m.channel, market: m.code, name: m.name, currency: m.currency, accountId: account.id, account: connectionLabel(account).label, main: i === 0, languages }))
  }).sort((a, b) => rank(ORDER, a.channel) - rank(ORDER, b.channel) || rank(HOME, a.market) - rank(HOME, b.market) || a.market.localeCompare(b.market) || Number(b.main) - Number(a.main))
}
export const placesOf = (spots: readonly Spot[]): Place[] => spots.flatMap(({ languages, ...s }) => languages.map((language) => ({ ...s, key: `${s.key}:${language}`, language, languageName: languageName(language), kinds: kindsOf(s.channel) })))
