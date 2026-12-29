/**
 * P5.4 — Amazon buyer personal data: we do not ask for it, so we do not hold it.
 *
 * Plan row: *"Amazon buyer data: use a Restricted Data Token where we read buyer
 * personal data — **or stop reading it if we do not need it**."*
 *
 * ## The answer is the second branch, and it is measured
 *
 * Amazon redacts buyer PII from `getOrders` / `getOrder` unless the call carries a
 * **Restricted Data Token** (`POST /tokens/2021-03-01/restrictedDataToken`). Nexus has
 * never minted one: `createRestrictedDataToken` occurs **once** in the entire
 * codebase, inside the gateway's list of read-shaped POST operations — a name in a
 * `Set`, with no call site.
 *
 * Development database, 2026-09-21, **4,464** Amazon orders:
 *
 * | column | rows with a value |
 * |---|---|
 * | `customerEmail` | **0** |
 * | `customerId` | **0** |
 * | `customerName` | 4,464 — **every one the literal string `'Amazon customer'`** |
 * | `shippingAddress` present | 3,908 |
 * | `shippingAddress` with `AddressLine1` | **0** |
 *
 * The stored address keys are `City, CountryCode, PostalCode, StateOrRegion` (and
 * occasionally `County`, `CompanyName`) — exactly the non-personal subset Amazon
 * returns without an RDT, and what shipping cost and tax need.
 *
 * **So no Amazon buyer personal data is stored anywhere.** The row is complete without
 * building anything.
 *
 * ## 🔴 What this test is actually for
 *
 * The risk runs the other way. Three readers (`pickCustomerName`,
 * `pickCustomerEmail`, and the `ShippingAddress` store) are written as if PII will
 * arrive. If an RDT is ever added — for a genuine reason, or by someone "completing"
 * those readers — `customerEmail` silently starts filling with real buyer addresses,
 * into a column with no retention rule, no field-security decision and no operator
 * awareness.
 *
 * This holds the decision. Minting an RDT becomes a visible diff that has to carry a
 * reason, rather than a side effect.
 */

import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..')

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue
    const p = join(dir, entry)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (p.endsWith('.ts')) out.push(p)
  }
  return out
}

/** Real code lines only — a comment naming the operation is documentation. */
const codeLines = (src: string) => src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))

describe('Restricted Data Token (P5.4 — the decision, held)', () => {
  const files = walk(SRC).filter((f) => !f.endsWith('.test.ts'))

  it('nothing mints a Restricted Data Token', () => {
    const hits: string[] = []
    for (const file of files) {
      for (const line of codeLines(readFileSync(file, 'utf8'))) {
        if (/restrictedDataToken|restricted_data_token/i.test(line)) {
          // The gateway's operation-name Set is the ONE allowed occurrence: it
          // classifies the operation as read-shaped, it does not call it.
          if (file.endsWith('gateway/amazon-sdk.ts') && line.includes("'createRestrictedDataToken'")) continue
          hits.push(`${file.replace(SRC, 'src')}: ${line.trim().slice(0, 120)}`)
        }
      }
    }
    expect(
      hits,
      'A Restricted Data Token makes Amazon send real buyer PII into Order.customerEmail / ' +
        'shippingAddress. If that is intended, say why here and give the data a retention rule ' +
        `first — see build/P5.4.md:\n${hits.join('\n')}`,
    ).toEqual([])
  })

  it('positive control: the gateway DOES still name the operation', () => {
    // Without this, the census above passes just as well if the string vanished and
    // the pattern stopped matching anything at all.
    const sdk = readFileSync(join(SRC, 'services', 'gateway', 'amazon-sdk.ts'), 'utf8')
    expect(codeLines(sdk).filter((l) => l.includes("'createRestrictedDataToken'"))).toHaveLength(1)
  })

  it('no SP-API call sends an RDT as its access token', () => {
    // The other shape: an RDT minted elsewhere and passed as `x-amz-access-token`.
    const hits: string[] = []
    for (const file of files) {
      for (const line of codeLines(readFileSync(file, 'utf8'))) {
        if (/x-amz-access-token/i.test(line) && /rdt|restricted/i.test(line)) {
          hits.push(`${file.replace(SRC, 'src')}: ${line.trim().slice(0, 120)}`)
        }
      }
    }
    expect(hits).toEqual([])
  })
})

describe('the readers that would receive it (P5.4)', () => {
  const orders = readFileSync(join(SRC, 'services', 'amazon-orders.service.ts'), 'utf8')

  it('the fallback that all 4,464 stored names actually came from is still there', () => {
    expect(orders).toContain("'Amazon customer'")
  })

  it('the email reader still yields an empty string, not a null or a placeholder', () => {
    // 0 of 4,464 rows have an email. If this ever returns something else, the column
    // starts holding personal data.
    expect(orders).toContain("return order.BuyerInfo?.BuyerEmail ?? ''")
  })

  it('the decision is written where the readers are, not only in a document', () => {
    expect(orders).toMatch(/P5\.4 — buyer personal data/)
    expect(orders).toMatch(/Restricted Data Token/)
  })
})

/**
 * Orders v2026-01-01 needs no Restricted Data Token: once Amazon grants the
 * Direct-to-Consumer Shipping role, asking for `includedData=RECIPIENT` / `BUYER`
 * is enough to receive name, street, phone and e-mail. So the RDT census above no
 * longer covers the risk alone. This holds the same decision for the v2026 path:
 * the sections are named in ONE file, behind a code constant that is false.
 * docs/fulfillment-redesign/outbound/amazon-address/plan.md (PR 0).
 */
describe('Orders v2026-01-01 buyer personal data (amazon-address PR 0)', () => {
  const files = walk(SRC).filter((f) => !f.endsWith('.test.ts'))
  const ORDERS_2026 = join('services', 'marketplaces', 'amazon-orders-2026.ts')
  const PATTERNS: Array<{ name: string; re: RegExp; allowed: Record<string, string> }> = [
    {
      name: 'RECIPIENT',
      re: /['"`]RECIPIENT['"`]/,
      allowed: { [ORDERS_2026]: 'the one includedData list, behind AMAZON_BUYER_PII_ALLOWED' },
    },
    {
      name: 'BUYER',
      re: /['"`]BUYER['"`]/,
      allowed: {
        [ORDERS_2026]: 'the one includedData list, behind AMAZON_BUYER_PII_ALLOWED',
        [join('services', 'reviews', 'adapters', 'ebay-feedback-rest.adapter.ts')]: "eBay's feedback role, not Amazon",
      },
    },
    {
      name: 'deliveryAddress',
      re: /\bdeliveryAddress\b/,
      allowed: {
        [ORDERS_2026]: 'the wire type, and the mapper that keeps only the non-personal keys',
        [join('services', 'gateway', 'redact.ts')]: 'the call-ledger redaction list (it removes the key)',
      },
    },
    { name: 'buyerInfo', re: /\bbuyerInfo\b/, allowed: {} },
  ]

  /**
   * Messages (24 December 2026): in a chat `'BUYER'` says who wrote ("from the buyer"), nothing is asked of Amazon with it.
   * These files may use the word, and only while they name no `includedData` and no Orders API: then it is Amazon's section.
   */
  const chatFile = (rel: string) => rel.startsWith(join('services', 'messages') + '/')
    // Returns (24 December 2026): `'US' | 'BUYER'` says who pays the way back. The answer pages: `kind: 'BUYER'` of a chat.
    || rel.startsWith(join('services', 'returns', 'desk') + '/') || rel === join('services', 'outside', 'buyer-answer.service.ts')
    || [join('routes', 'messages.routes.ts'), join('scripts', 'seed-messages-dev.ts'),
      // The chats of a buyer, and of an order: `kind: 'BUYER'` of a thread.
      join('services', 'customers', 'buyers.ts'), join('services', 'orders', 'order-facts.ts'),
      // Claude's tools for the chats (29 December 2026): `kind: 'BUYER'` of a thread, `lastFrom === 'BUYER'` of its newest message.
      join('services', 'comms', 'buyer-message.service.ts'), ...['buyer-answer-kit.ts', 'chat-work.tools.ts'].map((name) => join('services', 'agents', 'tools', name))].includes(rel)
  const ASKS_FOR_ORDERS = /includedData|orders\/(?:v0|2026)|searchOrders|getOrderAddress|getOrderBuyerInfo/i

  it('a chat file asks Amazon for no order data (so its word BUYER is never the section of an order)', () => {
    const chats = files.map((file) => file.slice(SRC.length + 1)).filter(chatFile)
    expect(chats.length).toBeGreaterThan(20)
    expect(chats.filter((rel) => codeLines(readFileSync(join(SRC, rel), 'utf8')).some((line) => ASKS_FOR_ORDERS.test(line)))).toEqual([])
  })

  for (const { name, re, allowed } of PATTERNS) {
    it(`${name} appears only where it is allowed`, () => {
      const hits: string[] = []
      for (const file of files) {
        const rel = file.slice(SRC.length + 1)
        if (rel in allowed) continue
        if (name === 'BUYER' && chatFile(rel)) continue
        for (const line of codeLines(readFileSync(file, 'utf8'))) {
          if (re.test(line)) hits.push(`src/${rel}: ${line.trim().slice(0, 120)}`)
        }
      }
      expect(
        hits,
        `${name} asks Amazon for (or reads) buyer personal data outside the allowed file. The ship-to is ` +
          'fetched at label time and stored encrypted — see docs/fulfillment-redesign/outbound/amazon-address/plan.md:\n' +
          hits.join('\n'),
      ).toEqual([])
    })
  }

  const source = readFileSync(join(SRC, ORDERS_2026), 'utf8')

  it('AMAZON_BUYER_PII_ALLOWED is the literal false, in code (no env var can lift it)', async () => {
    expect(codeLines(source).filter((l) => /AMAZON_BUYER_PII_ALLOWED\s*=/.test(l))).toEqual([
      'export const AMAZON_BUYER_PII_ALLOWED = false',
    ])
    const mod = await import('./marketplaces/amazon-orders-2026.js')
    expect(mod.AMAZON_BUYER_PII_ALLOWED).toBe(false)
    expect(mod.ORDERS_2026_INCLUDED_DATA).not.toContain('RECIPIENT')
    expect(mod.ORDERS_2026_INCLUDED_DATA).not.toContain('BUYER')
    // Positive control: the list is still the one the sync sends, not emptied.
    // CANCELLATION: whether the buyer asked to cancel, and why; it names nobody.
    expect(mod.ORDERS_2026_INCLUDED_DATA).toEqual(['PROCEEDS', 'FULFILLMENT', 'CANCELLATION'])
  })

  it('inside the allowed file, RECIPIENT and BUYER sit on the one line guarded by the constant', () => {
    const named = codeLines(source).filter((l) => /['"`](RECIPIENT|BUYER)['"`]/.test(l))
    expect(named).toHaveLength(1)
    const lines = source.split('\n')
    const at = lines.findIndex((l) => l === named[0])
    expect(lines[at - 1]).toMatch(/ORDERS_2026_INCLUDED_DATA[^=]*=\s*AMAZON_BUYER_PII_ALLOWED$/)
  })

  it('the mapper keeps no buyer, name, street or phone', () => {
    // toV0Order is the only door from a v2026 answer into the stored v0 shape.
    const mapper = source.slice(source.indexOf('export function toV0Order('), source.indexOf('export function rememberOrderItems('))
    expect(mapper.length).toBeGreaterThan(0)
    for (const key of ['BuyerInfo', 'BuyerEmail', 'BuyerName', 'Name:', 'AddressLine', 'Phone', '.name', '.phone', 'addressLine']) {
      expect(codeLines(mapper).filter((l) => l.includes(key)), key).toEqual([])
    }
  })
})
