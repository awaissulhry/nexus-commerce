import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { ORDER_FLOW_NS } from './flow-words'

/**
 * owr-s2-mounts (BLOCKS A47; the override kit): "Send the design for approval" while the customer still has a design to approve — the
 * API answers 409 override/REPLACES_WAITING (owr-ov-a7); the order page mounts the ONE "Do it anyway…" window from the flow's
 * `designOverride` state, and its act sends the design again with the reason (use-order-flow.ts onSendDesign(override)).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-s2-mounts (A47): the design window on the order page', () => {
  it('the order page mounts the ONE window from the flow state: open while warnings, closed by it, its act resends with the override', () => {
    const page = read('./OrderRecord.tsx')
    expect(page).toContain("import { DoItAnywayWindow } from '../../../../lib/window-shell/view/DoItAnywayWindow'")
    expect(page).toContain(
      "<DoItAnywayWindow open={flow.designOverride.warnings !== null} onClose={flow.designOverride.onClose} warnings={flow.designOverride.warnings ?? []} act={{ words: flowWords('design.send'), run: flow.designOverride.onSend, busy: flow.model?.design.busy ?? false }} problem={designProblem /* gh-s1-desk (E9) */} />", // gh-s1-desk (E9): + the refusal in the window
    )
    expect(page.match(/<DoItAnywayWindow /g)?.length).toBe(1)
  })
  it('the state it reads: the warning in the flow words, the resend with the override, closed after a send', () => {
    const flow = read('./band/use-order-flow.ts')
    expect(flow).toContain("warning.code === 'REPLACES_WAITING' ? { ...warning, words: office('design.replaces') } : warning")
    expect(flow).toContain('onSend: (override: OverrideInput) => sendDesignNow(override), onClose: () => setDesignWarnings(null)')
    expect(flow).toContain('...(override ? { override } : {})')
  })
  it('its words exist in both languages: the act and the warning', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale][ORDER_FLOW_NS]!
      expect(words['design.send'], `${locale} design.send`).toEqual(expect.any(String))
      expect(words['design.replaces'], `${locale} design.replaces`).toEqual(expect.any(String))
    }
  })
})
