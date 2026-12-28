/** Requests of buyers: the window says what goes, what stays and why, and never more than the server does. */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { doneWords, goesWords, keepWords, namesWarning, PLACE_WORDS, rowsThatGo, shownPlaces, type Look } from './buyerRequestsModel'

const api = (path: string) => readFileSync(new URL(`../../../../../api/src/${path}`, import.meta.url), 'utf8')
const goes = { chats: 2, messages: 3, files: 1, consents: 1, proof: 'x' }
const look = (over: Partial<Look> = {}): Look => ({ state: 'one', names: ['Lina Prova'], emails: ['l@example.test'], buyerId: 'c', places: [{ id: 'orders', count: 2 }, { id: 'chats', count: 3 }, { id: 'papers', count: 0 }], goes, later: 0, keepUntil: null, ...over })

describe('requests of buyers', () => {
  it('🔴 every place of the server has its words, and only what its delete really touches is marked as going', () => {
    const places = [...api('services/privacy/buyer-places.ts').matchAll(/ {2}place(?:<\w+>)?\('(\w+)'/g)].map(([, id]) => id).sort()
    expect(places.length).toBe(17)
    expect(Object.keys(PLACE_WORDS).sort()).toEqual(places)
    expect(Object.entries(PLACE_WORDS).filter(([, one]) => one.goes).map(([id]) => id)).toEqual(['chats', 'consent'])
    // The way of Shopify's own requests: a third delete in the service needs its line here.
    expect(api('services/privacy/buyer-privacy.service.ts').match(/await (purgeThread|redactShopifyMarketingConsent)\(/g)).toHaveLength(2)
    expect(api('services/privacy/buyer-privacy.service.ts')).not.toMatch(/prisma\.\w+\.(delete|deleteMany|update|updateMany|create|upsert)\(/)
  })
  it('counts in words', () => {
    expect(goesWords(goes)).toBe('2 chats with 3 messages and 1 file, and 1 answer to advertising')
    expect([goesWords({ chats: 1, messages: 0, files: 0, consents: 0 }), goesWords({ chats: 0, messages: 0, files: 0, consents: 2 })]).toEqual(['1 chat', '2 answers to advertising'])
    expect(rowsThatGo(goes)).toBe(7)
    expect(doneWords({ done: { chats: 0, messages: 0, files: 0, consents: 0 }, failed: 1, left: goes, later: 0 })).toBe('Nothing was deleted.')
  })
  it('shows what stands somewhere; a chat that is clean already does not go again', () => {
    expect(shownPlaces(look()).map(({ id, n, goes: go, words }) => [id, n, go, words])).toEqual([
      ['chats', 3, true, 'Name, address, e-mail and files go. The words stay without the person. 1 is clean already'], ['orders', 2, false, 'The law wants them for years']])
    expect(shownPlaces(look({ goes: { ...goes, chats: 0 } }))[0]).toMatchObject({ goes: false, words: 'Clean already: the person is out of them' })
  })
  it('🔴 more than one name asks a person; the day the last order may go is said', () => {
    expect(namesWarning(look())).toBeNull()
    expect(namesWarning(look({ names: ['A', 'B'] }))).toBe('These orders carry 2 names: A, B.')
    expect(keepWords({ day: '2037-05-02T00:00:00Z', paper: true }, () => '2 May 2037')).toBe('The last order stays until 2 May 2037: an invoice hangs on it.')
  })
  it('🔴 what is typed never stands in an address', () => {
    const page = readFileSync(new URL('./BuyerRequests.tsx', import.meta.url), 'utf8')
    expect(page).not.toMatch(/useSearchParams|searchParams|\?q=|query\(/)
    expect(page.match(/`\$\{PATH\}\/(look|file|forget)`/g)).toHaveLength(3)
  })
})
