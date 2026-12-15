/**
 * FBA v3 FB-18 — the pallet gate: pallets (partnered LTL) move only when BOTH hold — the server switch
 * NEXUS_ENABLE_FBA_PALLET_QUOTES=1 (default off) AND the market's pallet path confirmed by the Owner
 * (FbaMarketSetting.palletPcpConfirmed, FB-10). Either off → every pallet door answers its held words and nothing calls
 * Amazon. A read of one settings row; no Amazon call. Kept apart from pallets.service so the runner can ask it.
 */
import prisma from '../../db.js'
import { MARKETPLACE_ID_TO_CODE } from '../../utils/marketplace-code.js'
import { FBA_PALLET_QUOTES_ENV, fbaPalletQuotesEnabled } from './contract.js'

export interface FbaPalletGate {
  ok: boolean
  /** The server switch. */
  env: boolean
  /** The market's pallet path (palletPcpConfirmed). */
  confirmed: boolean
  market: string | null
  /** Why it is off (empty when on). */
  words: string
}

/** The gate for a plan's marketplace (Amazon's marketplace id, or a two-letter code). */
export async function palletGate(marketplace: string | null | undefined): Promise<FbaPalletGate> {
  const env = fbaPalletQuotesEnabled()
  const market = marketplace ? (MARKETPLACE_ID_TO_CODE[marketplace] ?? (/^[A-Z]{2}$/.test(marketplace) ? marketplace : null)) : null
  const row = market ? await prisma.fbaMarketSetting.findFirst({ where: { marketplace: market }, select: { palletPcpConfirmed: true } }) : null
  const confirmed = row?.palletPcpConfirmed === true
  const why: string[] = []
  if (!env) why.push(`pallet quotes are off on this server (${FBA_PALLET_QUOTES_ENV})`)
  if (!confirmed) why.push(market ? `the pallet path is not confirmed for ${market} (FBA settings, the Owner)` : 'the plan names no Amazon market')
  return { ok: env && confirmed, env, confirmed, market, words: why.length ? `Pallets are held: ${why.join('; ')}.` : '' }
}
