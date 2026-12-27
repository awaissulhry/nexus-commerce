/**
 * PES.1 — parsing PES.5's readiness response.
 *
 * Extracted from the hook so the risky part is testable without a browser or a live API. It is
 * risky because it is the one place a wire value becomes a percentage on a chip, and the failure
 * mode is silent: a coerced `null`, a numeric string, or a `NaN` that renders as `0%` states "we
 * checked and everything required is missing" about a scope nobody scored.
 */

import { SCOPE_READINESS_STATES } from '@/design-system/grid/renderers/readiness'
import { getBackendUrl } from '@/lib/backend-url'
import type { ReadinessVerdict } from '@nexus/shared/listing-readiness'
import type { ReadinessMatrixEntry, ScopeReadiness, ScopeReadinessQuery } from './types'

/**
 * A dot's words off the wire. Strict: without the sentence and the headline there is no verdict (the dot then says its
 * state's word); a part that is not what it should be is dropped, never guessed.
 */
export function parseVerdict(raw: unknown): ReadinessVerdict | undefined {
  const v = raw as Partial<Record<keyof ReadinessVerdict, unknown>> | null | undefined
  if (!v || typeof v !== 'object' || typeof v.summary !== 'string' || !v.summary || typeof v.headline !== 'string') return undefined
  const text = (value: unknown): value is string => typeof value === 'string'
  const show = v.show as { aliasId?: unknown; rows?: unknown } | null | undefined
  const rows = Array.isArray(show?.rows) ? show.rows.filter((row): row is { productId: string; fields: unknown } => text(row?.productId) && !!row.productId)
    .map((row) => ({ productId: row.productId, fields: Array.isArray(row.fields) ? row.fields.filter(text) : [] })) : []
  return {
    summary: v.summary, headline: v.headline,
    details: Array.isArray(v.details) ? v.details.filter(text) : [],
    items: Array.isArray(v.items) ? v.items.filter((i): i is ReadinessVerdict['items'][number] => !!i && text(i.productId) && text(i.text))
      .map((i) => ({ productId: i.productId, sku: text(i.sku) ? i.sku : '', field: text(i.field) ? i.field : '', label: text(i.label) ? i.label : '', text: i.text, imageUrl: text(i.imageUrl) ? i.imageUrl : null })) : [],
    more: typeof v.more === 'number' && Number.isInteger(v.more) && v.more > 0 ? v.more : 0,
    show: rows.length ? { aliasId: text(show?.aliasId) ? show.aliasId : null, rows } : null,
  }
}

/** The four states the scope vocabulary allows. Anything else is a contract change, not a value. */
const SCOPE_STATES = new Set<string>(SCOPE_READINESS_STATES)

/**
 * `{ scopes: [...] }` → `{ [scopeId]: ScopeReadiness }`.
 *
 * Deliberately strict in one direction only: a row it cannot understand is DROPPED (the chip then
 * renders its own `absent` with "not scored in this response"), never guessed at. Nothing here can
 * invent a percentage.
 */
export function parseReadinessResponse(json: unknown): Record<string, ScopeReadiness> {
  const out: Record<string, ScopeReadiness> = {}
  // Read as `unknown`, not as the declared response type: this runs against a wire, and typing the
  // input as the shape we HOPE for is what makes a defensive parser stop being one.
  const scopes = (json as { scopes?: unknown } | null)?.scopes
  if (!Array.isArray(scopes)) return out

  for (const raw of scopes as unknown[]) {
    if (!raw || typeof raw !== 'object') continue
    const s = raw as Record<string, unknown>
    if (typeof s.id !== 'string' || !s.id) continue

    // 🔴 Only a real, finite number is a percentage. `"92"`, `null`, `undefined` and `NaN` are all
    // "not scored" — coercing any of them is how a chip starts lying with a number.
    const pct = typeof s.pct === 'number' && Number.isFinite(s.pct) ? s.pct : null

    const state =
      typeof s.state === 'string' && SCOPE_STATES.has(s.state)
        ? (s.state as ScopeReadiness['state'])
        : 'absent'

    const verdict = parseVerdict(s.verdict)
    const req = s.required as { filled?: unknown; total?: unknown } | undefined
    const required =
      req && typeof req.filled === 'number' && typeof req.total === 'number'
        ? { filled: req.filled, total: req.total }
        : undefined

    out[s.id] = {
      pct,
      state,
      ...(Array.isArray(s.languages) ? { languages: s.languages.filter((entry): entry is NonNullable<ScopeReadiness['languages']>[number] => !!entry && typeof entry.language === 'string' && SCOPE_STATES.has(entry.state) && (entry.pct === null || typeof entry.pct === 'number' && Number.isFinite(entry.pct)))
        .map((entry) => { const verdict = parseVerdict(entry.verdict); return { language: entry.language, pct: entry.pct, state: entry.state, ...(verdict ? { verdict } : {}) } }) } : {}),
      ...(verdict ? { verdict } : {}),
      required,
      // Same strictness as `pct`: only a real finite number counts. `0` is meaningful here — it is
      // the "no rules configured" discriminator — so it must survive, exactly as a measured 0% does.
      mappingRules:
        typeof s.mappingRules === 'number' && Number.isFinite(s.mappingRules) ? s.mappingRules : null,
      // 🔴 Verbatim. The server's sentence names BOTH the coordinate and the product type and
      // carries two variables; re-templating it here would produce a second, drifting wording for
      // the same refusal (PES.5 §11 rule 1).
      note: typeof s.note === 'string' ? s.note : undefined,
      // Being checked again since a save (the server's mark, verbatim): the numbers above predate that save.
      ...(typeof s.pendingSince === 'string' ? { pendingSince: s.pendingSince } : {}),
    }
  }
  return out
}

/** The matrix uses the same percentage/state parser as the scope chips. */
export function parseReadinessMatrix(json: unknown): ReadinessMatrixEntry[] {
  const rows = (json as { matrix?: unknown } | null)?.matrix
  if (!Array.isArray(rows)) return []
  return rows.flatMap(raw => {
    if (!raw || typeof raw !== 'object' || typeof raw.coordinateKey !== 'string' || typeof raw.language !== 'string' || typeof raw.label !== 'string') return []
    if (!['channel', 'market', 'accountId', 'aliasId'].every(key => raw[key] === null || typeof raw[key] === 'string')) return []
    const score = parseReadinessResponse({ scopes: [{ ...raw, id: 'entry' }] }).entry
    // A-45 — `kind` survives only as a string, `requiredEmpty` only as a literal `true`: a flag that arrives as
    // "yes" or 1 is a contract change, and reading it as true would name a field "empty" that nobody measured.
    const missing = Array.isArray(raw.missing) ? raw.missing
      .filter((m: Record<string, unknown>) => m && ['productId','field','label','reason'].every(key => typeof m[key] === 'string'))
      .map((m: Record<string, unknown>) => ({ productId: m.productId as string, field: m.field as string, label: m.label as string, reason: m.reason as string,
        ...(typeof m.kind === 'string' ? { kind: m.kind } : {}), ...(m.requiredEmpty === true ? { requiredEmpty: true as const } : {}), ...(m.blocks === true ? { blocks: true as const } : {}) })) : []
    /**
     * LX.FIN (R-LX-22) — the per-product verdicts, parsed with the SAME strictness as the chip above and
     * for the same reason: these become a CELL in every row of the master sheet's per-coordinate readiness
     * column, and a coerced value there states a measurement nobody took. An entry whose state is not in
     * the scope vocabulary, or whose `pct` is not a finite number or `null`, is DROPPED — and a dropped
     * entry reads as `Not computed`, which is the truth about it.
     */
    const byProduct: NonNullable<ReadinessMatrixEntry['byProduct']> = {}
    const rawByProduct = raw.byProduct
    if (rawByProduct && typeof rawByProduct === 'object' && !Array.isArray(rawByProduct)) {
      for (const [productId, value] of Object.entries(rawByProduct as Record<string, unknown>)) {
        if (!productId || !value || typeof value !== 'object') continue
        const v = value as Record<string, unknown>
        if (typeof v.state !== 'string' || !SCOPE_STATES.has(v.state)) continue
        const pct = typeof v.pct === 'number' && Number.isFinite(v.pct) ? v.pct : null
        // A-45 — the product's own required counts only when BOTH are finite numbers (a half-count would put a
        // number on the card nobody measured), and its age only as a string.
        const req = v.required as { filled?: unknown; total?: unknown } | undefined
        const required = req && typeof req.filled === 'number' && Number.isFinite(req.filled) && typeof req.total === 'number' && Number.isFinite(req.total)
          ? { filled: req.filled, total: req.total } : undefined
        // Progress columns (2026-09-26) — the optional side, with the same strictness: a half-count is dropped, and a
        // dropped or absent side is left OUT and reads as NOT RECORDED, never as "nothing optional is empty".
        const opt = v.optional as { filled?: unknown; total?: unknown } | null | undefined
        const optional = opt && typeof opt.filled === 'number' && Number.isFinite(opt.filled) && typeof opt.total === 'number' && Number.isFinite(opt.total)
          ? { filled: opt.filled, total: opt.total } : null
        byProduct[productId] = { pct, state: v.state as ScopeReadiness['state'], ...(typeof v.note === 'string' ? { note: v.note } : {}),
          ...(required ? { required } : {}), ...(optional ? { optional } : {}), ...(typeof v.computedAt === 'string' ? { computedAt: v.computedAt } : {}),
          ...(typeof v.pendingSince === 'string' ? { pendingSince: v.pendingSince } : {}) }
      }
    }
    const optionalMissing = Array.isArray(raw.optionalMissing) ? raw.optionalMissing
      .filter((m: Record<string, unknown>) => m && ['productId', 'field', 'label'].every(key => typeof m[key] === 'string'))
      .map((m: Record<string, unknown>) => ({ productId: m.productId as string, field: m.field as string, label: m.label as string })) : []
    return [{ ...score, coordinateKey: raw.coordinateKey, channel: raw.channel, market: raw.market, accountId: raw.accountId, aliasId: raw.aliasId,
      language: raw.language, label: raw.label, missing, optionalMissing, byProduct, computedAt: typeof raw.computedAt === 'string' ? raw.computedAt : null }]
  })
}

/**
 * P2 (2026-09-30, I4-9) — merge a readiness read of ONE coordinate (`?only=coordinate`, asked after a save) into the
 * family-wide answer the scope menu shows. The chip taken is the saved channel's only (a Shared chip is never taken from
 * a coordinate read). Every matrix entry the answer carries replaces the entry with its key: each entry is a complete
 * verdict for its own coordinate and language, and a channel without markets answers for `GLOBAL` whatever market the
 * page shows (P2 review 8: Shopify's entry never updated).
 */
export function mergeCoordinateReadiness<T extends { byScope: Readonly<Record<string, ScopeReadiness>>; matrix: ReadinessMatrixEntry[] }>(
  previous: T, json: unknown, coordinate: { channel: string; market: string; accountId?: string | null },
): T {
  const scopes = parseReadinessResponse(json)
  const fresh = parseReadinessMatrix(json)
  const replaced = new Set(fresh.map((entry) => `${entry.coordinateKey}\u0000${entry.language}`))
  return {
    ...previous,
    byScope: scopes[coordinate.channel] ? { ...previous.byScope, [coordinate.channel]: scopes[coordinate.channel] } : previous.byScope,
    matrix: fresh.length ? [...previous.matrix.filter((entry) => !replaced.has(`${entry.coordinateKey}\u0000${entry.language}`)), ...fresh] : previous.matrix,
  }
}

/**
 * Editing speed (2026-10-13) — does any verdict of this answer say it is being checked again? The server marks a
 * family's readiness pending when a Shared save lands and rebuilds it right after the save's answer; a read normally
 * waits for that, but it gives up after 20 s (continuous editing) and a failed rebuild is redone by the next drain
 * (~1 min). Until then the numbers are the reading from before the save.
 */
export function readinessPending(answer: { byScope: Readonly<Record<string, ScopeReadiness>>; matrix: readonly ReadinessMatrixEntry[] }): boolean {
  return Object.values(answer.byScope).some(scope => !!scope.pendingSince)
    || answer.matrix.some(entry => !!entry.pendingSince || Object.values(entry.byProduct ?? {}).some(product => !!product.pendingSince))
}

/** The master sheet's notice while its progress is being checked again (its bars still show the earlier reading). */
export const PROGRESS_CHECKING_STATUS = {
  tone: 'info' as const,
  label: 'Checking progress…',
  detail: 'A save changed this family. Nexus is checking its progress again; until it finishes, the bars show the reading from before that save.',
}

/**
 * While an answer is pending the page reads again: every 5 s for the first minute (the rebuild after a save takes a few
 * seconds), then every 15 s until two minutes. A rebuild that failed is redone by the drain once its mark is 30 s old,
 * on its next minute, so it lands 30–90 s after the save plus its own run: inside the second minute.
 */
export const PENDING_REREAD_FAST_MS = 5_000
export const PENDING_REREAD_SLOW_MS = 15_000
const FAST_REREADS = 12
const SLOW_REREADS = 4

/** The delay before the next re-read of a pending answer, or `null`: not pending, or the two minutes are used up. */
export function pendingRereadDelay(pending: boolean, rereadsSoFar: number): number | null {
  if (!pending) return null
  if (rereadsSoFar < FAST_REREADS) return PENDING_REREAD_FAST_MS
  return rereadsSoFar < FAST_REREADS + SLOW_REREADS ? PENDING_REREAD_SLOW_MS : null
}

/** The readiness read. `only: 'coordinate'` asks for the one channel coordinate a save moved (P2, I4-9). */
export function readinessUrl(productId: string, q: { market: string; locale?: string | null; channel?: string; listingId?: string; accountId?: string; only?: 'coordinate' }): string {
  const params = new URLSearchParams({ market: q.market, details: 'compact' })
  if (q.locale) params.set('locale', q.locale)
  if (q.channel) params.set('channel', q.channel)
  if (q.listingId) params.set('listingId', q.listingId)
  if (q.accountId) params.set('accountId', q.accountId)
  if (q.only) params.set('only', q.only)
  return `${getBackendUrl()}/api/products/${encodeURIComponent(productId)}/readiness?${params}`
}

/**
 * A re-read of the SAME coordinate failed: the last answer stays, with the reason and its own time (`at`), so the dot can
 * say "Not checked since 14:05". `null`: there is no answer to this question yet, so the failure itself is the answer.
 */
export function failedReread(previous: ScopeReadinessQuery, coordinate: string, message: string): ScopeReadinessQuery | null {
  return previous.status === 'ready' && previous.coordinate === coordinate ? { ...previous, refreshError: message } : null
}
