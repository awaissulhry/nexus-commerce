/**
 * Outbound › FBA automation › FBA settings (`…/fba/automation/settings`, plan U12 PR 3; board F07FbaSettings) — the pure
 * part. Today half only (plan D4): the page shows, read-only, the numbers the server uses today — the FBA send settings,
 * the From warehouse and the FBA pool (`GET /api/fulfillment/replenishment/fba`, the shared R-14 maths) and the Restock
 * report's age (`GET …/fba-restock/status`). Every write is held "Coming later" with the board's reason: the business
 * level, the warehouse switches, the runs and limits, Reset and Save. Nothing here writes. Framework-free (Node tests).
 */
import type { FbaPackMode, FbaRounding, FbaSendSettings } from '@nexus/shared/fba-send-qty'

import type { TimeOptions } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { comingLater } from '../../../_lib/heldWords'
import { STOCK_READ_LABEL, fbaNumbersOnRecord, restockText, stockReadItem, type FbaSkuAnswer, type RestockStatus } from '../fbaAutoModel'

export const PACK_WORDS: Record<FbaPackMode, string> = { CASE_AND_LOOSE: 'Case + loose', CASE_ONLY: 'Case-only', LOOSE_ONLY: 'Loose only' }
export const ROUNDING_WORDS: Record<FbaRounding, string> = { UP: 'Round up', DOWN: 'Round down', NEAREST: 'Round to nearest' }

const days = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} d`

/** The bands the settings make (board F07 §2): "Days to Amazon 9 · reorder point = FBA cover ≤ 16 d · High ≤ 9 d · Critical ≤ 4.5 d." */
export function bandsLine(s: Pick<FbaSendSettings, 'daysToAmazon' | 'safetyDays'>): string {
  const L = s.daysToAmazon
  return `Days to Amazon ${L} · reorder point = FBA cover ≤ ${days(L + s.safetyDays)} · High ≤ ${days(L)} · Critical ≤ ${days(L / 2)}.`
}

export const SETTINGS_COPY = {
  title: 'FBA settings',
  subtitle: 'Defaults for every rule of this business, the business level, and the switches only the Owner holds.',
  back: 'Back to FBA automation',
  todayTitle: 'Today: these are the numbers Nexus uses',
  todayText: 'FBA cover, the bands and our send quantity are worked out with the settings below. Changing them here, the business level, the warehouses that may feed FBA and the runs come with the FBA rules; every control is held until then.',
  noChanges: 'No changes',
  reset: 'Reset',
  save: 'Save',
  ownerTitle: 'Owner switches',
  ownerTag: 'Owner only',
} as const

/** The held reasons (board F07: "Coming later: FBA settings are not on main", in the person's words). */
export const SETTINGS_HELD = {
  save: comingLater('changing FBA settings from this page comes with the FBA rules; the numbers shown are the ones the server uses today'),
  reset: comingLater('there is nothing to reset: this page changes nothing yet'),
  level: comingLater('levels come with the rules: OFF, OBSERVE (dry run, log only), PROPOSE (a rule makes a draft). AUTO stays locked until 14 days, 10 real runs and 1 match, the Owner’s switch and Amazon writes on'),
  warehouses: comingLater('a rule can only pick warehouses switched on here; today every send starts from the From warehouse a person picks in the draft'),
  runs: comingLater('one clustered run for every business at the time set here; no FBA run is scheduled yet'),
} as const

/**
 * The FBA numbers' refusal, said for this page: the settings exist for the business, but the page reads them with the
 * FBA numbers, which need an FBA pool (and a From warehouse).
 */
export function settingsRefusal(refusal: 'forbidden' | 'noPool' | 'noFrom' | 'unknownFrom' | 'failed', message: string): { title: string; text: string; retry: boolean } {
  switch (refusal) {
    case 'noPool': return { title: 'The settings cannot be shown yet', text: 'FBA settings exist for this business, but this page reads them with the FBA numbers, and those need an Amazon FBA stock location (the FBA pool). Send a first shipment by hand in FBA shipments.', retry: false }
    case 'noFrom': return { title: 'The settings cannot be shown yet', text: 'FBA settings exist for this business, but this page reads them with the FBA numbers, and those need a default warehouse to send from.', retry: false }
    case 'unknownFrom': return { title: 'The From warehouse is not there', text: message, retry: false }
    case 'forbidden': return { title: 'FBA settings cannot be shown', text: 'You need the View replenishment permission to see the FBA settings.', retry: false }
    default: return { title: 'FBA settings could not be read', text: `${message} Nothing was changed.`, retry: true }
  }
}

export interface SettingsItem { label: string; value: string; hint?: string }

export interface SettingsSection {
  id: 'level' | 'days' | 'warehouses' | 'runs'
  step: number
  title: string
  text: string
  items: SettingsItem[]
  /** A line under the items (the bands). */
  note?: string
  /** The section's one held control: its label and reason. */
  held?: { label: string; reason: string }
  /** The whole section is Planned: a "Coming later" tag by its title. */
  later?: boolean
}

/** The page's four sections (board F07 1–4), Today half: live numbers where the server has them, "—" while unread. */
export function settingsSections(i: { answer: FbaSkuAnswer | null; restock: RestockStatus | null; opts?: TimeOptions }): SettingsSection[] {
  const { answer, restock } = i
  const s = answer?.settings ?? null
  const v = (fn: (x: FbaSendSettings) => string) => (s ? fn(s) : '—')
  return [
    {
      id: 'level', step: 1, title: 'Business level', later: true,
      text: 'The highest level any rule of this business may act at. New businesses start OFF.',
      items: [{ label: 'Level', value: 'OFF', hint: 'No rule exists yet: nothing runs' }],
      held: { label: 'Level: OFF', reason: SETTINGS_HELD.level },
    },
    {
      id: 'days', step: 2, title: 'Days and cover',
      text: answer ? (answer.settingsSource === 'BUSINESS' ? 'Saved for this business. Used for FBA cover and our send quantity.' : 'The defaults: none saved for this business yet.') : 'Used for FBA cover and our send quantity.',
      items: [
        { label: 'Days to Amazon', value: v((x) => days(x.daysToAmazon)), hint: 'Prep + transit + check-in, one number' },
        { label: 'Safety', value: v((x) => days(x.safetyDays)), hint: 'Owner-set days' },
        { label: 'Target cover', value: v((x) => days(x.targetCoverDays)), hint: 'What a send aims for once it arrives' },
        { label: 'Keep back', value: v((x) => days(x.keepBackDays)), hint: 'Own channels a day × this, held at From' },
        { label: 'Rounding', value: v((x) => ROUNDING_WORDS[x.rounding]) },
        { label: 'Pack', value: v((x) => PACK_WORDS[x.packMode]) },
        { label: 'Sales window', value: answer ? `${answer.speedWindowDays} days` : '—', hint: 'All EU pool markets, the speed Replenishment uses' },
      ],
      note: s ? bandsLine(s) : undefined,
    },
    {
      id: 'warehouses', step: 3, title: 'Warehouses that may feed FBA',
      text: 'A rule can only pick warehouses switched on here. Today the numbers start from the business’s default warehouse.',
      items: [
        { label: 'From warehouse', value: answer?.from.code ?? '—', hint: 'The default warehouse' },
        { label: 'FBA pool', value: answer?.pool.code ?? '—', hint: answer?.pool.markets.length ? `Pool markets: ${answer.pool.markets.join(', ')}` : undefined },
        { label: 'Restock report', value: restockText(restock, answer?.pool.markets ?? [], i.opts?.now), hint: restock ? `Read once a day; older than ${restock.staleDays} d is stale` : undefined },
        answer ? stockReadItem(answer.fbaSync, i.opts, fbaNumbersOnRecord(answer.rows)) : { label: STOCK_READ_LABEL, value: '—' },
      ],
      held: { label: 'Choose warehouses', reason: SETTINGS_HELD.warehouses },
    },
    {
      id: 'runs', step: 4, title: 'Runs and limits', later: true,
      text: 'One clustered run for every business; it never runs once per server.',
      items: [
        { label: 'Run at', value: '—', hint: 'No run is scheduled' },
        { label: 'Units a day, all drafts', value: '—' },
        { label: 'Notify', value: '—' },
      ],
      held: { label: 'Set the runs', reason: SETTINGS_HELD.runs },
    },
  ]
}

/** The Owner's switches (board F07, right card), Today: what is true now, never a sample. */
export const OWNER_SWITCHES: readonly SettingsItem[] = [
  { label: 'Server stop', value: 'Planned', hint: 'One switch will stop every FBA run on every business' },
  { label: 'Amazon writes', value: 'Not shown here', hint: 'While they are off, a plan sent to Amazon waits as Held (FBA shipments says so)' },
  { label: 'Send without approval (AUTO)', value: 'Locked', hint: 'Gate: 14 days · 10 real runs · 1 match, and the Owner’s switch' },
  { label: 'Placement confirm', value: 'Always a person', hint: 'Final, and Amazon charges the fees' },
]
