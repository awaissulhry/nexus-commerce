'use client'

import { Camera, Mic, Paperclip, Search, X } from 'lucide-react'
import { Button, FilterChip, Input, Select } from '@nexus/ui/primitives'
import type { Translate } from '../../../lib/i18n/messages'
import { FIND_KINDS, finding, NO_FIND, type FindKind, type FindQuery } from '../model'
import type { ListSearch } from '../search'

const KIND_ICON: Readonly<Record<FindKind, typeof Search>> = { ALL: Search, PHOTO: Camera, VOICE: Mic, FILE: Paperclip /* session 5 N24 */ }

/**
 * owr-s5-3 (prototype chat.js:93 `chatSearchBar`, the floor door: `.fl .cd-q` 46 → 48, `.fl .fk` 38 → 48 to tap) — the ONE search bar of
 * the floor chat, in the list (over every chat, `chatSearchBar('floor', keys, false)`) and in one chat (`chatSearchBar('floor', [key],
 * true)`): the box with × "Clear the search" while searching · "Find in" All · Photos · Voice · "From anybody" and who wrote what is
 * there (in the floor's words). Draws its query; every change goes to `onFind`.
 * owr-s5-20 step 3 (look S5-2 (3); P v2.css `.cd-q` + `.fl .cd-q`): the box is a FILLED grey pill — the search mark inside it (the DS
 * field's leading glyph, not a shaded adornment), no line until it is typed in (chat.css `.fw-fchat-q` on the DS field itself).
 * owr-s5-23 step 2 (look S5-3b (2)): ONE × while searching — this bar's; the browser's own clear of a search box is hidden (chat.css).
 */
export function FindBar({ query, writers, t, onFind }: { query: FindQuery; writers: readonly string[]; t: Translate; onFind: (query: FindQuery) => void }) {
  const set = (next: Partial<FindQuery>) => onFind({ ...query, ...next })
  return (
    <div className="fw-fchat-find">
      <Input
        type="search"
        fieldClassName="fw-fchat-q"
        value={query.q}
        placeholder={t('find.box')}
        aria-label={t('find.box')}
        leadingIcon={<Search size={20} aria-hidden />}
        suffix={
          finding(query) ? (
            <Button size="sm" variant="quiet" className="icon fw-fchat-x" aria-label={t('find.clear')} title={t('find.clear')} onClick={() => onFind(NO_FIND)}>
              <X size={20} aria-hidden />
            </Button>
          ) : null
        }
        onChange={(event) => set({ q: event.target.value })}
      />
      <div className="fw-fchat-fk">
        <span className="fw-cp-cap">{t('find.in')}</span>
        {FIND_KINDS.map((kind) => {
          const Icon = KIND_ICON[kind]
          return (
            <FilterChip key={kind} className="fw-fchat-chip" pressed={query.kind === kind} onClick={() => set({ kind })}>
              <Icon size={18} aria-hidden />
              {t(`find.kind.${kind}`)}
            </FilterChip>
          )
        })}
        <Select className="fw-fchat-from" aria-label={t('find.fromLabel')} value={query.from ?? ''} onChange={(event) => set({ from: event.target.value || null })}>
          <option value="">{t('find.from')}</option>
          {writers.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </Select>
      </div>
    </div>
  )
}

/** A search's own line while it is not answered: "Searching…", "No network" (the found messages need it), or failed with Try again. */
export function SearchTold({ search, t, onRetry }: { search: ListSearch | null; t: Translate; onRetry: () => void }) {
  if (search?.state === 'reading')
    return (
      <p className="fw-cp-state" role="status">
        {t('search.reading')}
      </p>
    )
  if (search?.state === 'offline')
    return (
      <p className="fw-cp-state" role="status">
        {t('search.offline')}
      </p>
    )
  if (search?.state === 'failed')
    return (
      <div className="fw-cp-state" role="alert">
        <span>{t('search.failed')}</span>
        <Button size="sm" onClick={onRetry}>
          {t('list.retry')}
        </Button>
      </div>
    )
  return null
}
