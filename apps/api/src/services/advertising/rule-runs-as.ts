/**
 * How a rule really runs. A rule of a maker has a switch of its own in its first action (`control`): on 'manual' every look is a dry run and
 * its changes wait for a yes, whatever its level says (`evaluateRule`, automation-rule.service.ts). So on AUTO and on OBSERVE it proposes.
 * For what a page shows and counts; nothing here changes how a rule runs. Pure.
 */
export const asksItself = (actions: unknown): boolean => (Array.isArray(actions) ? (actions[0] as { control?: unknown } | null | undefined)?.control : null) === 'manual'
export const runsAs = <L extends string>(level: L, actions: unknown): L | 'PROPOSE' => ((level === 'AUTO' || level === 'OBSERVE') && asksItself(actions) ? 'PROPOSE' : level)
