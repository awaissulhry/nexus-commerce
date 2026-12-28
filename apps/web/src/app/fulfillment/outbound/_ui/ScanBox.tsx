'use client'

/**
 * Outbound v2 — the header scan box (P1 §2d; boards O01 / O02 / O02p): "Scan order, tracking, SKU or batch". A page passes
 * its scope (`_lib/scan.ts`: `queueScan` on the Ship queue; Pick lists add theirs). Reading lives in `_lib/scanReader.ts`:
 * 150 ms after the last key, the next key aborts the read before it, only the newest answer counts, and a scanner's
 * Enter that comes before any answer is remembered and read at once — one match opens it, otherwise the words filter
 * the page. Up to 4 matches, each opens the order popup on this page; from 3 characters the last row puts the words in
 * the page's search. ↑/↓/Enter/Esc: the DS `SuggestField`.
 *
 * Width: 300 px in the page header, the full width on a phone (`scanBox.module.css`).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ScanBarcode } from 'lucide-react'
import { SuggestField, type SuggestItem } from '@/design-system/components'
import { usePageRouter } from '../../_area/pageRouter'
import { browserWorkspaceId, workspaceHref } from '@/lib/workspaces/paths'
import { SCAN_DEBOUNCE_MS, SCAN_LABEL, SCAN_PLACEHOLDER, SCAN_PLACEHOLDER_SHORT, type ScanScope } from '../_lib/scan'
import { createScanReader, type ScanAnswer } from '../_lib/scanReader'
import s from './scanBox.module.css'

export const SCAN_READ_FAILED = 'Matches could not be read. Type again to try again.'

export function ScanBox({ scope, touch, autoFocus }: { scope: ScanScope; touch?: boolean; autoFocus?: boolean }) {
  const router = usePageRouter()
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => { if (autoFocus) box.current?.focus() }, [autoFocus])
  const [value, setValue] = useState('')
  const [answer, setAnswer] = useState<ScanAnswer | null>(null)
  const scopeRef = useRef(scope)
  scopeRef.current = scope
  const routerRef = useRef(router)
  routerRef.current = router

  const reader = useMemo(() => createScanReader(() => scopeRef.current, {
    debounceMs: SCAN_DEBOUNCE_MS,
    onAnswer: setAnswer,
    onOpen: (hit) => { setValue(''); setAnswer(null); routerRef.current.push(hit.href, { scroll: false }) },
    onFilter: (run) => { run(); setValue(''); setAnswer(null) },
  }), [])
  useEffect(() => () => reader.dispose(), [reader])

  const change = (next: string) => { setValue(next); reader.type(next) }

  const q = value.trim()
  const filter = scope.filter(q)
  const current = answer && answer.q === q ? answer : null
  const items: SuggestItem[] = (current?.list ?? []).map((h) => ({
    // The anchor carries the business's own address (⌘-click opens the right one); a plain click routes on the client.
    id: h.key, name: h.name, desc: h.desc, href: workspaceHref(browserWorkspaceId(), h.href),
  }))
  if (filter && current) items.push({ id: 'filter', name: filter.label, onSelect: () => { filter.run(); change('') } })

  return (
    <SuggestField
      ref={box}
      touch={touch}
      className={s.scan}
      value={value}
      onChange={change}
      items={items}
      // The list opens once the read for these words answered; before that the box only shows the words.
      open={!!current}
      note={current?.failed ? SCAN_READ_FAILED : current && current.list.length === 0 ? scope.none : null}
      ariaLabel={SCAN_LABEL}
      placeholder={touch ? SCAN_PLACEHOLDER_SHORT : SCAN_PLACEHOLDER}
      leadingIcon={<ScanBarcode size={13} aria-hidden />}
      onNavigate={(event, item) => {
        const hit = current?.list.find((h) => h.key === item.id)
        if (!hit || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
        event.preventDefault()
        change('')
        router.push(hit.href, { scroll: false })
      }}
      // A scanner ends with Enter, often before any answer: the reader remembers it (one match opens, else filter).
      onEnter={(words) => reader.enter(words)}
    />
  )
}
