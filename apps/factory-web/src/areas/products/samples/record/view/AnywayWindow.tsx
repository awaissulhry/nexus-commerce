'use client'

import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { OverrideWarning } from '../../../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../../../lib/window-shell/view/DoItAnywayWindow'
import { SamplesMessages, useWords } from '../../parts'

/**
 * owr-s4-ov7a (design/finish-audit-2026-12-03 BLOCKS A53; the Owner 2026-12-04: everything overridable) — the kit's window on the
 * sample record: "Make the next round anyway" (a round not rejected) and "Sent and decided in one step" (a swatch the brand saw in
 * person). The act's own button sends it again with the reason.
 */
export function SamplesAnywayWindow({ anyway, onClose, run }: { anyway: { readonly warnings: readonly OverrideWarning[]; readonly act: 'nextRound' | 'swatch' } | null; onClose: () => void; run: (override: OverrideInput) => void }) {
  return (
    <SamplesMessages>
      <Window anyway={anyway} onClose={onClose} run={run} />
    </SamplesMessages>
  )
}

function Window({ anyway, onClose, run }: { anyway: { readonly warnings: readonly OverrideWarning[]; readonly act: 'nextRound' | 'swatch' } | null; onClose: () => void; run: (override: OverrideInput) => void }) {
  const { t } = useWords()
  return <DoItAnywayWindow open={anyway !== null} onClose={onClose} warnings={anyway?.warnings ?? []} act={{ words: t(anyway?.act === 'swatch' ? 'anyway.swatchGo' : 'anyway.nextGo'), run }} />
}
