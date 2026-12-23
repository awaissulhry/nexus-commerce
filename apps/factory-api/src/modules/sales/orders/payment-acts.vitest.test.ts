import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { tellsOfPayment } from '@nexus/factory-domain/sales/order-log/payments'

/**
 * Every act that is written on an order and speaks of a payment is one of those the order's history keeps from who does not hear that the order waits
 * for money. This walks the source, so a new act of that kind cannot be forgotten.
 */
const SRC = fileURLToPath(new URL('../../../', import.meta.url))
const DOMAIN = fileURLToPath(new URL('../../../../../../packages/factory-domain/src/', import.meta.url))
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : entry.name.endsWith('.ts') && !entry.name.includes('vitest') ? [join(dir, entry.name)] : []))
const OF_MONEY = /pay|paid|deposit|schedule|waive|planByHand|invoice|credit|refund|settle/i
/** They speak of the word, not of a payment: the history says them to everybody. */
const NOT_A_PAYMENT: ReadonlySet<string> = new Set<string>([])

describe('the acts of an order that tell of a payment', () => {
  it('the rule holds back what it should, and nothing else of the order', () => {
    for (const act of ['orders.schedulePaid', 'orders.waiveStep', 'orders.planByHand', 'orders.depositAgain', 'orders.paymentNotice.answer', 'portalOrders.paymentNotice', 'payments.record', 'invoices.settleOrders']) expect(tellsOfPayment(act), act).toBe(true)
    for (const act of ['orders.promise', 'orders.priority', 'orders.confirm', 'orders.customerMaterials.plan', 'production.baskets.move', 'shipping.warehouseLeg.arrived']) expect(tellsOfPayment(act), act).toBe(false)
  })
  it('every such act written on an order is one of them', () => {
    const sources = [...files(SRC), ...files(DOMAIN)].map((path) => ({ path, text: readFileSync(path, 'utf8') }))
    const names = new Map(sources.flatMap(({ text }) => [...text.matchAll(/const ([A-Z_]+) = '([a-zA-Z]+\.[\w.]+)'/g)].map((match) => [match[1]!, match[2]!] as const)))
    const found = new Set<string>()
    for (const { path, text } of sources) {
      const lines = text.split('\n')
      lines.forEach((line, at) => {
        for (const match of line.matchAll(/\baction: (?:'([\w.]+)'|([A-Z_]+)\b)/g)) {
          const act = match[1] ?? names.get(match[2]!)
          if (act && /recordType: 'SalesOrder'/.test(lines.slice(at, at + 4).join('\n')) && OF_MONEY.test(act) && !NOT_A_PAYMENT.has(act) && !tellsOfPayment(act)) found.add(`${act} (${relative(SRC, path)}:${at + 1})`)
        }
      })
    }
    expect(names.size).toBeGreaterThan(10)
    expect([...found]).toEqual([])
  })
})
