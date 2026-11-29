import type { Locator, Page } from '@playwright/test'

/**
 * owb-po-f4b: the portal Orders page opens on the Sheet (S2's ONE part, owb-po7b); a request written like an e-mail is one of its P rows
 * (key `inquiry:<id>`, `po/sheet/adapter.ts`), its subject in the What cell. Found by its subject.
 */
export const sheetRequestRow = (page: Page, subject: string): Locator => page.locator('.ag-row[row-id^="inquiry:"]', { hasText: subject }).first()
