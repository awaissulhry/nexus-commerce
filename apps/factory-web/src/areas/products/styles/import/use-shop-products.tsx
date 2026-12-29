'use client'

import { useMemo, type ReactNode } from 'react'
import { COMMERCE_IMPORTER_KEY } from '@nexus/factory-domain/product/commerce-import/importer'
import { useLocale } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { TakeBack } from '../../../admin/import/take-back/TakeBack'
import { useSheetImport } from './sheet-import'
import { SheetImportDialog } from './view/SheetImportDialog'

/** Who may bring in the shop's products: they make styles, and run an import with its file. */
export const mayBringShop = (permissions: readonly string[]): boolean => ['product.styles.manage', 'imports.run', 'files.upload'].every((right) => permissions.includes(right))

/**
 * Products › "Bring in your shop's products…": the shop's own export through the ONE import wizard, checked first, then written as drafts.
 * `open` is null for who may not. `onArrived`: something was written, and the window is closed.
 */
export function useShopProducts(onArrived: () => void): { readonly open: (() => void) | null; readonly window: ReactNode } {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const locale = useLocale()
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const rights = useMemo(() => ({ view: held.has('imports.view'), run: held.has('imports.run') && held.has('files.upload'), apply: held.has('imports.apply'), people: false }), [held])
  const companies = useMemo(() => session.companies.map((company) => ({ id: company.id, name: company.name })), [session.companies])
  const sheet = useSheetImport(api, { importerKey: COMMERCE_IMPORTER_KEY, companyId: session.company?.id ?? companies[0]?.id ?? '', companies, everyCompany: null, rights, locale: locale === 'en' ? 'en' : 'it', onApplied: onArrived })
  return { open: mayBringShop(session.permissions) ? sheet.open : null, window: sheet.model ? <SheetImportDialog model={sheet.model} actions={sheet.actions} takeBack={sheet.model.wizard.job ? <TakeBack job={sheet.model.wizard.job} onJob={sheet.onJob} /> : null} /> : null }
}
