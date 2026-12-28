/** The forecast method a person pinned per kind of SKU (`ForecastMethodPin`): the nightly forecast reads it once for each run. */
import prisma from '../../db.js'
import { PIN_METHODS, SKU_KINDS, type MethodPins, type PinMethod, type SkuKind } from '../holt-winters.service.js'

export const isKind = (v: unknown): v is SkuKind => (SKU_KINDS as readonly unknown[]).includes(v)
export const isMethod = (v: unknown): v is PinMethod => (PIN_METHODS as readonly unknown[]).includes(v)

/** No row, or a method this release does not have = Nexus picks the method itself. */
export async function readMethodPins(): Promise<MethodPins> {
  const rows = await prisma.forecastMethodPin.findMany({ select: { kind: true, method: true } })
  return Object.fromEntries(rows.filter((r) => isKind(r.kind) && isMethod(r.method)).map((r) => [r.kind, r.method]))
}
