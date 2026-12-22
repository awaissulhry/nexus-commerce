'use client'

import { useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import { SuggestField } from '@nexus/ui/components'
import { useT } from '../../../../lib/i18n/provider'
import { findAmong, type Findable } from '../../../../shell/palette/find-list'
import { findTexts, WHERE } from '../../../../shell/palette/find-words'

const MOST = 8

/** "Find a setting…": the settings (and what can be started here) by plain words of both languages; Enter opens the first one. */
export function FindSetting({ entries, prefix, onOpen, startWith = '' }: { entries: readonly Findable[]; prefix: string; onOpen?: (href: string) => void; startWith?: string }) {
  const f = useT('find')
  const [query, setQuery] = useState(startWith)
  const hits = useMemo(() => findAmong(query, entries, (entry) => findTexts(entry, f)).slice(0, MOST), [query, entries, f])
  const go = (href: string) => {
    setQuery('')
    if (onOpen) onOpen(href)
    else window.location.assign(href)
  }
  return (
    <SuggestField
      className="fw-set-find"
      value={query}
      onChange={setQuery}
      ariaLabel={f('label')}
      placeholder={f('title')}
      leadingIcon={<Search size={15} aria-hidden />}
      items={hits.map((entry) => ({ id: `${entry.kind}:${entry.id}`, name: f(`${entry.kind}.${entry.id}`), desc: f(`${WHERE[entry.kind]}.${entry.place}`), href: `${prefix}${entry.href}` }))}
      note={hits.length === 0 ? f('none') : null}
      onEnter={() => hits[0] && go(`${prefix}${hits[0].href}`)}
      onNavigate={(event, item) => {
        if (!onOpen || !item.href) return
        event.preventDefault()
        go(item.href)
      }}
    />
  )
}
