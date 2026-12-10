'use client'

/**
 * Outbound v2 — the header scan box (P1 §2d; boards O01 / O02 / O02p): "Scan order, tracking, SKU or batch". A page passes
 * its scope (`_lib/scan.ts`: `queueScan` on the Ship queue; Pick lists add theirs). Reads wait 150 ms after the last key
 * and the next key aborts the read before it; up to 4 matches, each opens the order popup on this page; from 3
 * characters the last row puts the words in the page's search. ↑/↓/Enter/Esc: the DS `SuggestField`.
 *
 * Width: 300 px in the page header, the full width on a phone (`scanBox.module.css`).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ScanBarcode } from 'lucide-react'
import { SuggestField, type SuggestItem } from '@/design-system/components'
import { useRouter } from '@/lib/workspaces/navigation'
import { browserWorkspaceId, workspaceHref } from '@/lib/workspaces/paths'
import { SCAN_DEBOUNCE_MS, SCAN_LABEL, SCAN_PLACEHOLDER, type ScanHit, type ScanScope } from '../_lib/scan'
import s from './scanBox.module.css'

export const SCAN_READ_FAILED = 'Matches could not be read. Type again to try again.'

export function ScanBox({ scope }: { scope: ScanScope }) {
  const router = useRouter()
  const [value, setValue] = useState('')
  const [hits, setHits] = useState<{ q: string; list: ScanHit[]; failed: boolean } | null>(null)
  const controller = useRef<AbortController | null>(null)
  const q = value.trim()
  const reads = q.length >= scope.minChars

  useEffect(() => {
    controller.current?.abort()
    if (!reads) { setHits(null); return }
    const ac = new AbortController()
    controller.current = ac
    const t = window.setTimeout(() => {
      scope.find(q, ac.signal).then(
        (list) => { if (!ac.signal.aborted) setHits({ q, list, failed: false }) },
        () => { if (!ac.signal.aborted) setHits({ q, list: [], failed: true }) },
      )
    }, SCAN_DEBOUNCE_MS)
    return () => { window.clearTimeout(t); ac.abort() }
  }, [q, reads, scope])

  const filter = scope.filter(q)
  const current = hits && hits.q === q ? hits : null
  const items = useMemo<SuggestItem[]>(() => {
    // The anchor carries the business's own address (⌘-click opens the right one); a plain click routes on the client.
    const list: SuggestItem[] = (current?.list ?? []).map((h) => ({ id: h.key, name: h.name, desc: h.desc, href: workspaceHref(browserWorkspaceId(), h.href) }))
    if (filter && current) list.push({ id: 'filter', name: filter.label, onSelect: () => { filter.run(); setValue('') } })
    return list
  }, [current, filter])

  return (
    <SuggestField
      className={s.scan}
      value={value}
      onChange={setValue}
      items={items}
      // The list opens once the read for these words answered; before that the box only shows the words.
      open={!!current}
      note={current?.failed ? SCAN_READ_FAILED : current && current.list.length === 0 ? scope.none : null}
      ariaLabel={SCAN_LABEL}
      placeholder={SCAN_PLACEHOLDER}
      leadingIcon={<ScanBarcode size={13} aria-hidden />}
      onNavigate={(event, item) => {
        const hit = current?.list.find((h) => h.key === item.id)
        if (!hit || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
        event.preventDefault()
        setValue('')
        router.push(hit.href, { scroll: false })
      }}
      // A scanner ends with Enter: one match opens it; otherwise the words filter the page.
      onEnter={() => {
        const only = current?.list.length === 1 ? current.list[0] : undefined
        if (only) { setValue(''); router.push(only.href, { scroll: false }) }
        else if (filter) { filter.run(); setValue('') }
      }}
    />
  )
}
