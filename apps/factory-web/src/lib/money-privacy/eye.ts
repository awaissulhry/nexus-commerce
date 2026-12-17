import { GRAIN_PERMISSIONS } from '@nexus/factory-domain/auth/grains/grains'

/**
 * N18 — who gets the eye (the Owner's pick 1A, 2026-12-17: everyone who sees ANY amount — prices, costs, wages — not only the
 * price right). Nobody else: no eye on the floor (its shell never mounts one), on a link page (no person, no top bar), or for a
 * person who holds no money grain (there is nothing to hide).
 */

/** The office: the session holds any money grain (`money.price`, `money.cost`, `money.margin`, `money.wages`, `money.pay`). */
export const officeMoneyEye = (permissions: readonly string[]): boolean => GRAIN_PERMISSIONS.some((grain) => permissions.includes(grain))

/** The portal: the person holds `money.price`, the portal's only money grain (empty before the terms and in the office's preview). */
export const portalMoneyEye = (can: ReadonlySet<string>): boolean => can.has('money.price')
