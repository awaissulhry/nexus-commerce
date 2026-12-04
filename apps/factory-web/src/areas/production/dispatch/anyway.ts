import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { overrideWarningsOf, type OverrideWarning } from '../../../lib/window-shell/override'
import { needsReason } from './model'

/**
 * owr-s5-ov-c4-web (design/finish-audit-2026-12-03/BLOCKS.md § 2 rows C45, C49; build/notes/owr-s5-ov-c4-web-design.md, main's yes of
 * 2026-12-04) — the dispatch board's acts on the override kit. A give, a reassign or a move the API stops with warnings the person may
 * pass (409, every issue `override/<CODE>`: NOT_QUALIFIED — a person held by a missing skill alone; WRONG_WORK_CENTRE — a station of another
 * work centre, "covering another line") opens the ONE "Do it anyway…" window; its act sends the SAME body under the SAME key again with
 * `override`. A warned person's reason (`refusal/OVERRIDE_REASON_NEEDED`) is asked first as before, and both are kept for the next try.
 * Cancel (null) sends nothing more. An authorisation, an inactive station, a hard stop stay refusals (thrown, as before).
 */

/** What the act carries on a try again: the WARN's reason, the kit's override. */
export interface Passes {
  readonly overrideReason?: string
  readonly override?: OverrideInput
}

export interface PassAsks {
  /** The site's rule wants a reason for a warned person (absent: the caller handles it, as the Assign dialog does). */
  readonly reason?: () => Promise<string | null>
  /** The "Do it anyway…" window: its override, or null (Cancel). */
  readonly anyway: (warnings: OverrideWarning[]) => Promise<OverrideInput | null>
}

/** The act, tried again with what each refusal asks for (each asked once); null: the person kept it as it was. */
export async function withPasses<T>(attempt: (passes: Passes) => Promise<T>, asks: PassAsks): Promise<T | null> {
  let passes: Passes = {}
  for (;;) {
    try {
      return await attempt(passes)
    } catch (error) {
      if (asks.reason && passes.overrideReason === undefined && needsReason(error)) {
        const reason = await asks.reason()
        if (reason === null) return null
        passes = { ...passes, overrideReason: reason }
        continue
      }
      const warnings = passes.override === undefined ? overrideWarningsOf(error) : null
      if (!warnings) throw error
      const override = await asks.anyway(warnings)
      if (!override) return null
      passes = { ...passes, override }
    }
  }
}

/** The kit's codes the board has its own words for (dispatch.json `refusal.*`, as its notices say them). */
const OWN_WORDS: ReadonlySet<string> = new Set(['NOT_QUALIFIED', 'WRONG_WORK_CENTRE'])

/** The window's lines in the board's own words, else the API's. */
export const dispatchAnywayWords = (warnings: readonly OverrideWarning[], say: (key: string) => string): OverrideWarning[] =>
  warnings.map((warning) => ({ code: warning.code, words: OWN_WORDS.has(warning.code) ? say(`refusal.${warning.code}`) : warning.words }))
