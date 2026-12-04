'use client'

import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { OverrideWarning } from '../../../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../../../lib/window-shell/view/DoItAnywayWindow'
import { SamplesMessages, useWords } from '../../parts'

/**
 * owr-s4-ov7a (design/finish-audit-2026-12-03 BLOCKS A53; the Owner 2026-12-04: everything overridable) — the kit's window on the
 * sample record: "Make the next round anyway" (a round not rejected) and "Sent and decided in one step" (a swatch the brand saw in
 * person); owr-s4-ov7b "Change decision…" (the office's own decision goes back for a new one). The act's own button sends it
 * (again) with the reason.
 */
/** owr-s4-ov7b: "Change decision…" of a round or a swatch joins the two ov7a acts. */
export type AnywayAct = 'nextRound' | 'swatch' | 'changeRound' | 'changeSwatch'
const ACT_WORDS: Record<AnywayAct, string> = { nextRound: 'anyway.nextGo', swatch: 'anyway.swatchGo', changeRound: 'anyway.changeGo', changeSwatch: 'anyway.changeGo' }

export function SamplesAnywayWindow({ anyway, onClose, run }: { anyway: { readonly warnings: readonly OverrideWarning[]; readonly act: AnywayAct } | null; onClose: () => void; run: (override: OverrideInput) => void }) {
  return (
    <SamplesMessages>
      <Window anyway={anyway} onClose={onClose} run={run} />
    </SamplesMessages>
  )
}

function Window({ anyway, onClose, run }: { anyway: { readonly warnings: readonly OverrideWarning[]; readonly act: AnywayAct } | null; onClose: () => void; run: (override: OverrideInput) => void }) {
  const { t } = useWords()
  // A change of decision is its own act: the window says what it does (no refusal came before it).
  const change = anyway?.act === 'changeRound' || anyway?.act === 'changeSwatch'
  const warnings = change ? [{ code: 'SAMPLE_DECISION_CHANGE', words: t(anyway?.act === 'changeRound' ? 'anyway.changeRoundWarn' : 'anyway.changeSwatchWarn') }] : (anyway?.warnings ?? [])
  return <DoItAnywayWindow open={anyway !== null} onClose={onClose} warnings={warnings} act={{ words: t(ACT_WORDS[anyway?.act ?? 'nextRound']), run }} />
}
