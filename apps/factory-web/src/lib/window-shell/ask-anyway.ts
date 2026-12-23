import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { overrideWarningsOf, type OverrideWarning } from './override'

/**
 * An act that a person may be asked about once, wherever it is pressed: `withAnyway((override) => the call)`. The server refuses with warnings
 * (`override/<CODE>`): the ONE "Do it anyway" window opens over the page (view/AnywayHost.tsx, once in the office's shell), and the call goes again with the
 * person's yes. Closed without a yes, or with no shell around it (the portal, the floor), the refusal is the page's to say, as before.
 */
export interface AnywayAsk {
  readonly warnings: readonly OverrideWarning[]
  readonly answer: (override: OverrideInput | null) => void
}
let host: ((ask: AnywayAsk) => void) | null = null

/** The window's place: it takes every question until it goes. */
export function hostAnyway(open: (ask: AnywayAsk) => void): () => void {
  host = open
  return () => {
    if (host === open) host = null
  }
}

export async function withAnyway<T>(act: (override?: OverrideInput) => Promise<T>): Promise<T> {
  try {
    return await act()
  } catch (error) {
    const warnings = overrideWarningsOf(error)
    const open = host
    if (!warnings || !open) throw error
    const override = await new Promise<OverrideInput | null>((answer) => open({ warnings, answer }))
    if (!override) throw error
    return act(override)
  }
}
