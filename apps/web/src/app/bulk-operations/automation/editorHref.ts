/** Bulk operations › Automation and its rule editor (AUTO-2). The old `/automation/editor` link redirects to `new` (next.config.js). */
export const AUTOMATION_HREF = '/bulk-operations/automation'
export const NEW_RULE_HREF = `${AUTOMATION_HREF}/new`
export const ruleHref = (id: string) => `${AUTOMATION_HREF}/${encodeURIComponent(id)}`
