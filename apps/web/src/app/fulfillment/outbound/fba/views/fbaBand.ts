/**
 * FBA automation — THE band words and colours on every FBA view (FBA v3 Owner decision 1; boards X11 FbaSkusSupply,
 * X12 FbaProposalsSupply, X13 FbaSkuWindowSupply, F39 FbaSkusV3): ONE ladder, Critical (red) · Low (amber) · OK (green).
 *
 * The server's bands stay CRITICAL / HIGH / REORDER / OK (`fbaBand`: Critical ≤ L/2, High ≤ L, Reorder ≤ L + safety days)
 * and the rules still trigger on them; on screen HIGH and REORDER both say "Low" in amber. The SKUs strip, the band
 * filter (Low = HIGH + REORDER), the runway zones, Proposals, the Run log, Rules / Settings and the SKU window all read
 * from here — no copies. Pure: Node tests import it.
 */
import { SUPPLY_OVER_DAYS, levelOfFbaBand, type SupplyLevel } from '@nexus/shared/supply-status'
import type { StageTone } from '@/design-system/charts/stage-bar'

/** A band as the server answers it. */
export type FbaBand = 'CRITICAL' | 'HIGH' | 'REORDER' | 'OK'
export const FBA_BANDS: readonly FbaBand[] = ['CRITICAL', 'HIGH', 'REORDER', 'OK']

/** The band on screen: the one ladder. */
export type FbaBandLevel = 'CRITICAL' | 'LOW' | 'OK'
export const FBA_BAND_LEVELS: readonly FbaBandLevel[] = ['CRITICAL', 'LOW', 'OK']

export const FBA_BAND_LEVEL_WORDS: Readonly<Record<FbaBandLevel, string>> = { CRITICAL: 'Critical', LOW: 'Low', OK: 'OK' }
/** The pill tone (Critical red, Low amber, OK green). */
export const FBA_BAND_LEVEL_TONE: Readonly<Record<FbaBandLevel, 'danger' | 'warning' | 'success'>> = { CRITICAL: 'danger', LOW: 'warning', OK: 'success' }
/** The tone of a strip part or a runway zone (StageBar / the runway). */
export const FBA_BAND_LEVEL_STAGE: Readonly<Record<FbaBandLevel, Extract<StageTone, 'bad' | 'warn' | 'good'>>> = { CRITICAL: 'bad', LOW: 'warn', OK: 'good' }

const LEVEL_OF: Readonly<Record<FbaBand, FbaBandLevel>> = { CRITICAL: 'CRITICAL', HIGH: 'LOW', REORDER: 'LOW', OK: 'OK' }

export const isFbaBand = (v: unknown): v is FbaBand => (FBA_BANDS as readonly unknown[]).includes(v)
/** CRITICAL → Critical, HIGH and REORDER → Low, OK → OK. */
export const fbaBandLevel = (band: FbaBand): FbaBandLevel => LEVEL_OF[band]
/** "Critical" / "Low" / "OK"; an unknown value as it is. */
export const fbaBandWords = (band: string): string => (isFbaBand(band) ? FBA_BAND_LEVEL_WORDS[LEVEL_OF[band]] : band)
export const fbaBandTone = (band: FbaBand): 'danger' | 'warning' | 'success' => FBA_BAND_LEVEL_TONE[LEVEL_OF[band]]
/** Worst first (Critical 0, Low 1, OK 2): HIGH and REORDER rank together, as the screen says them. */
export const fbaBandRank = (band: string | null | undefined): number => (band && isFbaBand(band) ? FBA_BAND_LEVELS.indexOf(LEVEL_OF[band]) : 9)

/** The counts per screen band from the server's four (Low = HIGH + REORDER). */
export function fbaBandLevelCounts(bands: Readonly<Record<FbaBand, number>>): Record<FbaBandLevel, number> {
  return { CRITICAL: bands.CRITICAL, LOW: bands.HIGH + bands.REORDER, OK: bands.OK }
}

/** "18 low or critical", or null when none is. */
export function lowOrCriticalWords(n: number): string | null {
  return n > 0 ? `${n.toLocaleString('en-GB')} low or critical` : null
}

/**
 * The runway zones by days of cover, from the settings the server used: Critical ≤ L/2, Low ≤ L + safety days (the
 * server's High and Reorder, one zone on screen), then OK. `min1` keeps a zone at least a day wide (the SKUs runway).
 */
export function fbaRunwayZones(s: { daysToAmazon: number; safetyDays: number }, min1 = false): Array<{ until: number; tone: 'bad' | 'warn' | 'good'; label: string }> {
  const L = s.daysToAmazon
  const at = (d: number) => (min1 ? Math.max(1, d) : d)
  return [
    { until: at(Math.round(L / 2)), tone: FBA_BAND_LEVEL_STAGE.CRITICAL, label: FBA_BAND_LEVEL_WORDS.CRITICAL },
    { until: at(L + s.safetyDays), tone: FBA_BAND_LEVEL_STAGE.LOW, label: FBA_BAND_LEVEL_WORDS.LOW },
    { until: 100_000, tone: FBA_BAND_LEVEL_STAGE.OK, label: FBA_BAND_LEVEL_WORDS.OK },
  ]
}

/**
 * F39 / F41 (FW-25): the SKU's supply level AT AMAZON — the one ladder of every page (`@nexus/shared/supply-status`) from
 * the same days: Out = nothing sellable at Amazon or on the way · Critical / Low / OK = the band above · Over = cover above
 * `SUPPLY_OVER_DAYS`. Null when the SKU has no Amazon sales (no cover, no level), or its Amazon number was not read. The words are the ladder's own
 * (`SUPPLY_LEVEL_WORDS`); none are copied here.
 */
export function fbaSupplyLevel(r: { band: FbaBand | null; fbaCover: number | null; fbaAvailable: number; fbaInTransit: number; speed: number; skip?: { code: string } | null }): SupplyLevel | null {
  if (!(r.speed > 0) || r.skip?.code === 'AMAZON_NOT_READ') return null
  if (r.fbaAvailable + r.fbaInTransit <= 0) return 'OUT'
  if (r.fbaCover !== null && r.fbaCover > SUPPLY_OVER_DAYS) return 'OVER'
  return levelOfFbaBand(r.band)
}
