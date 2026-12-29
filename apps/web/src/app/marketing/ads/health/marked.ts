/** What was repaired or put on quiet, at the chosen shops: each trouble is found at one of them only. Pure (`marked.vitest.test.ts`). */
import type { AdsTodayTrouble } from '@nexus/shared/ads-today'

export const markedAt = <T extends { trouble: AdsTodayTrouble }>(list: readonly T[], shops: { amazon: boolean; ebay: boolean }): T[] => (shops.amazon === shops.ebay ? [...list] : list.filter((x) => (x.trouble.startsWith('ebay_') || x.trouble === 'changed_there') === shops.ebay))
