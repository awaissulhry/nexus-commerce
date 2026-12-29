/** Setting a VAT rate on the Tax tab. It counts in Insights from its day on; prices and invoices keep `Marketplace.vatRate`. */
import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { isDay, PeriodError } from '../numbers/period.js'
import { countryName, isArea, isEu, readVatRates, vatPercentOn, type VatPercent } from '../numbers/vat.js'

export async function setVatPercent(input: { country?: unknown; area?: unknown; percent?: unknown; fromDay?: unknown }, who: string | null): Promise<VatPercent & { country: string; area: string | null; name: string; fromDay: string; /** The rate that stood for the same first day; Undo writes it back. null = there was none. */ before: number | null }> {
  const country = typeof input.country === 'string' ? input.country.trim().toUpperCase().replace(/^GB$/, 'UK') : ''
  const area = typeof input.area === 'string' ? input.area.trim().toUpperCase() : ''
  const { percent, fromDay } = input
  if (!/^[A-Z]{2}$/.test(country) || !(isEu(country) || country === 'UK' || countryName(country) !== country)) throw new PeriodError('Choose a country.')
  if (area && !isArea(country, area)) throw new PeriodError('Nexus does not know this area.')
  if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0 || percent > 40) throw new PeriodError('Give the rate in percent, from 0 to 40. For 22 % write 22.')
  if (percent > 0 && percent < 1) throw new PeriodError(`${percent} is less than 1 %. For 22 % write 22, not 0.22.`)
  if (typeof fromDay !== 'string' || !isDay(fromDay)) throw new PeriodError('Give the first day of the rate, for example 2026-01-01.')
  const ratePercent = Math.round(percent * 100) / 100
  const key = { country, area, fromDay: new Date(`${fromDay}T00:00:00Z`) }
  const stood = await prisma.vatRate.findUnique({ where: { country_area_fromDay: workspaceKey(key) }, select: { ratePercent: true } })
  await prisma.vatRate.upsert({ where: { country_area_fromDay: workspaceKey(key) }, create: { ...key, ratePercent, setBy: who }, update: { ratePercent, setBy: who } })
  return { country, area: area || null, name: countryName(country), fromDay, before: stood ? Number(stood.ratePercent) : null, ...vatPercentOn(await readVatRates(), country, area || null, fromDay) }
}

/** Takes a rate that a person set away again (Undo). False: there is none. */
export async function dropVatPercent(input: { country?: string; area?: string; fromDay?: string }): Promise<boolean> {
  if (!input.country || !isDay(input.fromDay)) throw new PeriodError('Say which rate: the country and its first day.')
  return (await prisma.vatRate.deleteMany({ where: { country: input.country.toUpperCase(), area: (input.area ?? '').toUpperCase(), fromDay: new Date(`${input.fromDay}T00:00:00Z`) } })).count > 0
}
