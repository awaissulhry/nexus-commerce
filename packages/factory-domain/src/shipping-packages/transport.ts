import { CARRIER_NAMES } from '../shipping/labels/labels'
import { freightByRule, type FreightRuleSettings } from '../shipping/shipments/freight'
import type { TransportBy } from '../shipping/shipments'
import { PACKAGE_LIMITS, type PackageCourier, type PackagePayer } from './rules'

/**
 * The transport of a package: which couriers this customer may ask for, who pays, and the price it is shown before it sends. Set once for
 * a company and once for a customer (the customer's row wins, field by field); what neither row says comes from what the app knows: the
 * customer's own courier account (Party.freightBilling), else the site's freight rule. Pure.
 *
 * No courier needs a connection: a name is enough, the tracking number is typed or scanned when the goods leave, or the customer's own
 * label prints.
 */

/** A rule row as stored: null = this row says nothing about it. */
export interface PackageRuleRow {
  /** The names the customer may pick from; null: not said (the company's list). */
  readonly couriers: readonly string[] | null
  readonly payer: PackagePayer | null
  /** The transport price of a package, minor units of the company's currency. */
  readonly transportPrice: number | null
  /** True: the customer is only told when a piece waits or stays out. */
  readonly justTell: boolean | null
  /** True: what the packing bench proposes goes to the customer without the office. */
  readonly floorAsksCustomer: boolean | null
}

export const NO_RULE: PackageRuleRow = Object.freeze({ couriers: null, payer: null, transportPrice: null, justTell: null, floorAsksCustomer: null })

export interface PackageRule {
  readonly couriers: readonly string[]
  readonly payer: PackagePayer | null
  readonly transportPrice: number | null
  readonly justTell: boolean
  readonly floorAsksCustomer: boolean
}

/** The rule of one customer: its own row over the company's, field by field. */
export function ruleFor(company: PackageRuleRow | null, customer: PackageRuleRow | null): PackageRule {
  const pick = <Key extends keyof PackageRuleRow>(key: Key): PackageRuleRow[Key] => (customer?.[key] ?? company?.[key] ?? null) as PackageRuleRow[Key]
  return {
    couriers: pick('couriers') ?? [],
    payer: pick('payer'),
    // A customer's own payer without a price of its own is not the company's price for customers who pay.
    transportPrice: customer?.transportPrice ?? (customer?.payer ? null : (company?.transportPrice ?? null)),
    justTell: pick('justTell') ?? false,
    floorAsksCustomer: pick('floorAsksCustomer') ?? false,
  }
}

/** Courier names as typed: trimmed, each once whatever its capitals, at most 12. */
export function courierNames(names: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of names) {
    const name = raw.replace(/\s+/g, ' ').trim().slice(0, PACKAGE_LIMITS.courier)
    if (name === '' || seen.has(name.toLowerCase())) continue
    seen.add(name.toLowerCase())
    out.push(name)
  }
  return out.slice(0, PACKAGE_LIMITS.couriers)
}

/** The code the app knows a courier by ("DHL Express" → dhl_express); null: a courier it only knows by name. */
export function courierCodeOf(name: string | null): string | null {
  const wanted = name?.trim().toLowerCase() ?? ''
  if (wanted === '') return null
  return Object.entries(CARRIER_NAMES).find(([, known]) => known.toLowerCase() === wanted)?.[0] ?? null
}

export interface TransportFacts {
  readonly rule: PackageRule
  readonly courier: PackageCourier
  /** The customer has its own account with a courier (COLLECT, THIRD_PARTY). */
  readonly ownAccount: boolean
  readonly incoterm: string | null
  /** The freight rule of the site the goods leave from; null: none set. */
  readonly freight: FreightRuleSettings | null
  /** The currency and the sum of the nets of the orders the pieces are of. */
  readonly orderCurrency: string
  readonly ordersNet: number
}

export interface Transport {
  readonly payer: PackagePayer
  /** CUSTOMER: what it pays, minor units; null: no price is known, the factory says it with its answer. Else 0. */
  readonly price: number | null
}

/**
 * Who pays the transport and how much, before the customer sends. The customer's own label and collecting cost nothing here. A site that
 * charges nothing pays itself; one that charges by the parcel has no price until the boxes are packed.
 */
export function transportOf(facts: TransportFacts): Transport {
  if (facts.courier === 'OWN_LABEL') return { payer: 'CUSTOMER_ACCOUNT', price: 0 }
  if (facts.courier === 'COLLECTS') return { payer: 'FACTORY', price: 0 }
  const { rule } = facts
  if (rule.payer === 'FACTORY') return { payer: 'FACTORY', price: 0 }
  if (rule.payer === 'CUSTOMER_ACCOUNT' || (rule.payer === null && facts.ownAccount)) return { payer: 'CUSTOMER_ACCOUNT', price: 0 }
  if (rule.payer === 'CUSTOMER' && rule.transportPrice !== null) return { payer: 'CUSTOMER', price: rule.transportPrice }
  const byRule = freightByRule({ settings: facts.freight, transportBy: 'CARRIER', incoterm: facts.incoterm, orderCurrency: facts.orderCurrency, orderNet: facts.ordersNet, parcels: 0 })
  // Agreed that the customer pays the carriage itself (EXW, FCA): its courier sends it the bill.
  if (byRule.basis === 'BUYER_INCOTERM') return { payer: 'CUSTOMER_ACCOUNT', price: 0 }
  if (byRule.basis === 'FREE_FROM' || (rule.payer === null && byRule.charge === 0)) return { payer: 'FACTORY', price: 0 }
  // The customer pays, and only a rule "once for each shipment" gives a price before the boxes are packed.
  return { payer: 'CUSTOMER', price: byRule.basis === 'PER_SHIPMENT' && byRule.charge !== 0 ? byRule.charge : null }
}

/** Who carries the goods, as a shipment says it. FACTORY_PICKS: null, the site's own default. */
export const transportByOf = (courier: PackageCourier): TransportBy | null => (courier === 'FACTORY_PICKS' ? null : courier === 'COLLECTS' ? 'RECIPIENT' : 'CARRIER')

/** What each of a package's shipments charges: the whole price once, on the first; null: no price was agreed, nothing is charged. */
export const freightShares = (price: number | null, shipments: number): number[] => Array.from({ length: shipments }, (_, index) => (index === 0 ? (price ?? 0) : 0))
