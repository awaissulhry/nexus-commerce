import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { OverrideWarning } from '../../../lib/window-shell/override'

/**
 * A new design in the place of one the customer has not answered is a designer's usual day: the look says so and its one yes sends it. No second
 * window and no typed reason; the history keeps the ready words. Any other stop beside it keeps the "Do it anyway…" window.
 */
const REPLACES = 'REPLACES_WAITING'

export const onlyReplaces = (warnings: readonly Pick<OverrideWarning, 'code'>[] | null | undefined): boolean => !!warnings && warnings.length > 0 && warnings.every((warning) => warning.code === REPLACES)
export const inItsPlace = (words: string): OverrideInput => ({ reason: words, codes: [REPLACES] })
