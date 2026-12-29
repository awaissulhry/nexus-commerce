/**
 * Settings › Rules at one of its questions (its window). The word in the address is this list's own, not `rule`: the settings page that the window shows
 * reads `?rule=` itself (a rule of who is told, a rule of the machines), did not find the question among its rules and said "The rule the address names is no
 * longer there". A link of before (`?rule=`) still opens the window (RulesListPage).
 */
export const RULE_TERM = 'question'
export const ruleHref = (id: string): string => `/admin/rules?${RULE_TERM}=${encodeURIComponent(id)}`
