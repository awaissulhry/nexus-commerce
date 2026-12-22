'use client'

import { useEffect } from 'react'
import { Tabs } from '@nexus/ui/components'
import { Select } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import type { ListKey } from '../../../../list-frame/model'

/** The four parts of Documents & numbering, in the order of their keys 1 to 4. */
export const PAGE_VIEWS = ['looks', 'numbers', 'mail', 'required'] as const
export type PageView = (typeof PAGE_VIEWS)[number]

/** A person who may not see the documents has the numbers alone. */
const viewsFor = (documents: boolean): readonly PageView[] => (documents ? PAGE_VIEWS : ['numbers'])

/** The page's tabs, over each of its parts. */
export function DocumentsTabs({ view, documents = true, onView }: { readonly view: PageView; readonly documents?: boolean; readonly onView?: (view: PageView) => void }) {
  const t = useT('admin-documents')
  return <Tabs ariaLabel={t('docs.views.label')} overflow="scroll" active={view} onChange={(id) => onView?.(id as PageView)} tabs={viewsFor(documents).map((id) => ({ id, label: t(`docs.views.${id}`) }))} />
}

/** 1 to 4 open the page's parts, while nobody types and no window is open (`paused`). */
export function usePageViewKeys(onView: ((view: PageView) => void) | undefined, paused: boolean, documents = true): void {
  useEffect(() => {
    if (paused) return
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.closest('[role="dialog"]'))) return
      const next = PAGE_VIEWS[Number(event.key) - 1]
      if (!next || !viewsFor(documents).includes(next)) return
      event.preventDefault()
      onView?.(next)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onView, paused, documents])
}

/** Those keys, for a list's foot. */
export function usePageViewKeyList(documents = true): ListKey[] {
  const t = useT('admin-documents')
  return viewsFor(documents).map((view) => ({ keys: [String(PAGE_VIEWS.indexOf(view) + 1)], does: t(`docs.keys.${view}`) }))
}

/** Which company, when there are two or more: a look and a mail template are one company's. */
export function CompanySelect({ companies, companyId, onCompany }: { readonly companies: readonly { readonly id: string; readonly name: string; readonly status?: string }[]; readonly companyId: string | null; readonly onCompany?: (companyId: string) => void }) {
  const t = useT('admin-documents')
  const active = companies.filter((company) => company.status === undefined || company.status === 'ACTIVE' || company.id === companyId)
  if (active.length < 2) return null
  return (
    <Select size="sm" aria-label={t('docs.company.label')} value={companyId ?? ''} onChange={(event) => onCompany?.(event.target.value)}>
      {active.map((company) => (
        <option key={company.id} value={company.id}>
          {company.name}
        </option>
      ))}
    </Select>
  )
}
