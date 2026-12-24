'use client'

/** Find a family (a parent or a product without variants, drafts included) by SKU or title and add it to the preview. */
import { useEffect, useState } from 'react'
import { Search } from 'lucide-react'

import { SuggestField } from '@/design-system/components'
import { getBackendUrl } from '@/lib/backend-url'

import { fetchJson } from './fetchJson'
import type { LookupItem, PreviewProduct } from './types'
import styles from './description-studio.module.css'

export function ProductLookup({ onSelect, placeholder }: { onSelect: (p: PreviewProduct) => void; placeholder?: string }) {
  const [q, setQ] = useState('')
  const [found, setFound] = useState<{ term: string; items: LookupItem[]; failed: string | null } | null>(null)
  const [retry, setRetry] = useState(0)
  const term = q.trim()

  useEffect(() => {
    if (term.length < 2) return
    const ctrl = new AbortController()
    const t = setTimeout(() => {
      void fetchJson<{ items: LookupItem[] }>(`${getBackendUrl()}/api/products/lookup?q=${encodeURIComponent(term)}&limit=20`, { signal: ctrl.signal }).then((r) => {
        if (ctrl.signal.aborted || (!r.ok && r.aborted)) return
        setFound(r.ok ? { term, items: r.data.items ?? [], failed: null } : { term, items: [], failed: r.error })
      })
    }, 250)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [term, retry])

  // The answer of an older word is not an answer to this one.
  const answer = found?.term === term ? found : null
  return (
    <SuggestField className={styles.lookup}
      value={q} onChange={setQ} open={term.length >= 2} ariaLabel="Find a product to preview" placeholder={placeholder ?? 'Find a product by SKU or title'} leadingIcon={<Search size={14} aria-hidden />}
      items={answer?.failed
        ? [{ id: 'retry', name: 'Try again', desc: answer.failed, onSelect: () => setRetry((n) => n + 1) }]
        : (answer?.items ?? []).map((it) => ({
          id: it.id, name: it.sku, desc: [it.title, it.hasEbayListing ? null : 'not on eBay yet'].filter(Boolean).join(' · '),
          onSelect: () => { onSelect({ id: it.id, sku: it.sku, title: it.title, hasEbayListing: it.hasEbayListing }); setQ('') },
        }))}
      note={!answer ? 'Searching…' : answer.failed ? 'The search failed.' : answer.items.length === 0 ? `No product matches “${term}”.` : null}
    />
  )
}
