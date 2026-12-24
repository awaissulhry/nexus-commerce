/**
 * Where returns go to: the addresses of Rules (one per country, and one that stands for all others), else the default warehouse.
 * Its own small file, because the label (return-label.service.ts) and the page Rules both read it.
 */
import type { ReturnAddress, ReturnAddressInput } from '@nexus/shared/returns'
import prisma from '../../../db.js'

/** As it is stored in `ReturnSettings.addresses`: the fields a label needs, and nothing drawn. */
export type StoredAddress = ReturnAddressInput
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
/** "EU" and "*" stand for more than one country of the buyer. */
export const ADDRESS_FOR = /^(?:[A-Z]{2}|\*)$/

export function readAddress(raw: unknown): StoredAddress | null {
  const r = (raw ?? {}) as Record<string, unknown>
  const [country, toCountry] = [text(r.country, 2).toUpperCase() || '*', text(r.toCountry, 2).toUpperCase()]
  const out: StoredAddress = { country: r.country === '*' ? '*' : country, name: text(r.name, 80), address: text(r.address, 120), address2: text(r.address2, 120) || null, postalCode: text(r.postalCode, 20), city: text(r.city, 80), toCountry }
  return ADDRESS_FOR.test(out.country) && out.name && out.address && out.postalCode && out.city && /^[A-Z]{2}$/.test(toCountry) ? out : null
}
export const storedAddresses = (value: unknown): StoredAddress[] => (Array.isArray(value) ? value : []).flatMap((v) => readAddress(v) ?? [])

async function warehouseAddress(): Promise<StoredAddress | null> {
  const w = await prisma.warehouse.findFirst({ where: { isActive: true, sharedFromLocationId: null, addressLine1: { not: null } }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }], select: { name: true, addressLine1: true, addressLine2: true, city: true, postalCode: true, country: true } })
  return w ? readAddress({ country: '*', name: w.name, address: w.addressLine1, address2: w.addressLine2, postalCode: w.postalCode, city: w.city, toCountry: w.country }) : null
}
export interface LabelAddress { name: string; address: string; address2: string | null; postalCode: string; city: string; country: string }
/** The address on the label for a buyer in this country; null = nobody wrote one, and the warehouse has none. */
export async function returnAddressFor(buyerCountry: string): Promise<LabelAddress | null> {
  const country = buyerCountry.toUpperCase() === 'UK' ? 'GB' : buyerCountry.toUpperCase()
  const settings = await prisma.returnSettings.findFirst({ select: { addresses: true } })
  const own = storedAddresses(settings?.addresses)
  const hit = own.find((a) => a.country === country) ?? own.find((a) => a.country === '*') ?? await warehouseAddress()
  return hit && { name: hit.name, address: hit.address, address2: hit.address2 ?? null, postalCode: hit.postalCode, city: hit.city, country: hit.toCountry }
}
/** The addresses for the page Rules, with the warehouse as the one that counts when nobody wrote another. */
export async function addressList(stored: unknown): Promise<Array<ReturnAddress & { own: StoredAddress | null }>> {
  const own = storedAddresses(stored)
  const show = (a: StoredAddress, mine: boolean) => ({ country: a.country, name: a.name, lines: [a.address, ...(a.address2 ? [a.address2] : []), `${a.postalCode} ${a.city}`, a.toCountry], used: true, own: mine ? a : null })
  const house = own.some((a) => a.country === '*') ? null : await warehouseAddress()
  return [...own.map((a) => show(a, true)), ...(house ? [show(house, false)] : [])]
}
