/** What a role may do, in a few keys the invitation page has words for: at most four things it can, and what stays closed. Pure. */
import { expandPermissions, FEATURES as F, FIELDS, OWNER_ROLE_KEY } from '@nexus/shared/permissions'

export type RoleCan = 'everything' | 'pack' | 'stock' | 'products' | 'listings' | 'prices' | 'answer' | 'buy' | 'marketing' | 'money' | 'look'
export type RoleCannot = 'change' | 'money' | 'settings'
export interface RoleSummary { can: RoleCan[]; cannot: RoleCannot[] }

/** The role that holds the rights one person asked for, one by one (right-requests.service.ts). */
export const EXTRA_ROLE = 'extra_'
/** The roles as a person knows them. The extra rights stand beside a role and are none themselves; Settings › Team shows them. */
export function roleNamesOf(roles: ReadonlyArray<{ role: { key: string; name: string } }>): string[] {
  const own = roles.filter(({ role }) => !role.key.startsWith(EXTRA_ROLE))
  return (own.length ? own : roles).map(({ role }) => role.name)
}

export function roleSummary(roles: ReadonlyArray<{ key: string; permissions: string[] }>): RoleSummary {
  if (roles.some((role) => role.key === OWNER_ROLE_KEY)) return { can: ['everything'], cannot: [] }
  const has = expandPermissions(roles.flatMap((role) => role.permissions))
  const may = (...any: string[]) => any.some((right) => has.has(right))
  const rules: Array<[RoleCan, boolean]> = [
    ['pack', may(F.outboundManage, F.ordersFulfill)], ['stock', may(F.stockCount, F.inboundManage, F.inventoryAdjust)], ['products', may(F.productsEdit)], ['listings', may(F.listingsPublish)],
    ['prices', may(F.pricingEdit, F.productsPriceEdit)], ['answer', may(F.messagesSend)], ['buy', may(F.poApprove)], ['marketing', may(F.marketingContentEdit)], ['money', may(FIELDS.financialsView, FIELDS.financialsMarginsView)],
  ]
  const can = rules.filter(([, yes]) => yes).map(([key]) => key)
  const changes = can.some((key) => key !== 'money')
  return {
    can: changes ? can.slice(0, 4) : ['look', ...can],
    cannot: [...(changes ? [] : ['change' as const]), ...(may(FIELDS.financialsCostsView, FIELDS.financialsMarginsView, FIELDS.financialsView) ? [] : ['money' as const]), ...(may(F.settingsWorkspaceEdit) ? [] : ['settings' as const])],
  }
}
