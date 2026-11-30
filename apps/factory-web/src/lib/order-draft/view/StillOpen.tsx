'use client'

import { ChevronRight, Hourglass, Info } from 'lucide-react'
import { Card } from '@nexus/ui/components'
import { Tag } from '@nexus/ui/primitives'
import type { StillOpenEntry } from '../model'
import { useDraftWords } from '../words'

/**
 * Still open (od-w1.2, R1; 10-design-r1 § 4) — INFORMATION only, never a hold: one item per row with what is "Not decided yet" there
 * ("Team gloves · row 3 — Sizing · Colour · Pieces"), and the delivery date. An item is a button that moves the focus to its row. The
 * count is neutral (never danger); the foot says Send may go at any time (portal) / what the Confirm window asks (office). "Products:
 * none yet" while the table is empty. The data is the server's `stillOpen` (no price item, ever).
 *
 * owb-po-lm2d (look S1 row 3 item 2; prototype `cmpOpenHTML`): the New order window's look — "Still open [n]", "Nothing here stops you(,
 * but a subject). You can send now and fill the rest later.", then rows with a dot and › that take you to the field ("A subject — one
 * word is enough" first while the order has neither a subject nor a message; "The date you want it"). The list is ONE column in the
 * side card, so nothing runs off it.
 */
/** owr-s2-12 (walk 107): the window lists six rows, then "and n more". */
export const STILL_SHOWN = 6

export function StillOpen({ entries, openCount, noProducts, onGo, look = 'page', subjectNeeded = false, bare = false }: { entries: readonly StillOpenEntry[]; openCount: number; noProducts: boolean; onGo?: (entry: StillOpenEntry) => void; look?: 'page' | 'window'; subjectNeeded?: boolean; /** owr-s2-17 (look S2-5; P/portal.js `aside.cmp-side`): a part of the window's ONE side panel — no card of its own, its head a small capital label. */ bare?: boolean }) {
  const { t } = useDraftWords()
  if (look === 'window') {
    const rows: readonly StillOpenEntry[] = [...(subjectNeeded ? [{ id: 'subject', label: t('still.subject'), what: null, rowId: null }] : []), ...entries.map((entry) => (entry.id === 'date' ? { ...entry, label: t('still.date') } : entry))]
    const count = openCount + (subjectNeeded ? 1 : 0)
    const part = (
        <section className="fw-od-section fw-od-stillwin" aria-labelledby="od-still-title">
          <div className="fw-od-parthead">
            <h2 id="od-still-title" className={bare ? 'fw-odw-cap' : 'fw-od-h2'}>
              {t('still.title')}
            </h2>
            {count > 0 ? <Tag tone="neutral">{count}</Tag> : null}
          </div>
          {rows.length > 0 ? (
            <>
              <p className="fw-od-quiet">{t(subjectNeeded ? 'still.introSubject' : 'still.intro')}</p>
              <ul className="fw-od-still">
                {/* owr-s2-12 (walk 107; prototype cmpOpenHTML): six rows at most, then "and n more"; a row with nowhere to go is words only. */}
                {rows.slice(0, STILL_SHOWN).map((entry) => (
                  <li key={entry.id}>
                    {entry.go === false ? (
                      <span className="fw-od-stillitem is-still">
                        <span className="fw-od-stilldot" aria-hidden />
                        <span className="fw-od-stillname">
                          <span>{entry.label}</span>
                        </span>
                      </span>
                    ) : (
                      <button type="button" className="fw-od-stillitem" onClick={() => onGo?.(entry)}>
                        <span className={entry.id === 'subject' ? 'fw-od-stilldot is-need' : 'fw-od-stilldot'} aria-hidden />
                        <span className="fw-od-stillname">
                          <span>{entry.label}</span>
                          {entry.what ? <span className="fw-od-quiet">{entry.what}</span> : null}
                        </span>
                        <ChevronRight size={14} aria-hidden className="fw-od-stillgo" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {rows.length > STILL_SHOWN ? <p className="fw-od-quiet">{t('still.more', { n: rows.length - STILL_SHOWN })}</p> : null}
            </>
          ) : (
            <p className="fw-od-quiet">{t('still.none')}</p>
          )}
        </section>
    )
    return bare ? part : <Card padded>{part}</Card>
  }
  return (
    <Card padded>
      <section className="fw-od-section" aria-labelledby="od-still-title">
        <div className="fw-od-parthead">
          <h2 id="od-still-title" className="fw-od-h2">
            {t('still.title')}
          </h2>
          {openCount > 0 ? <Tag tone="neutral">{openCount === 1 ? t('still.count_one', { n: openCount }) : t('still.count_other', { n: openCount })}</Tag> : null}
        </div>
        {noProducts ? <p className="fw-od-quiet">{t('still.noProducts')}</p> : null}
        {entries.length > 0 ? (
          <ul className="fw-od-still">
            {entries.map((entry) => (
              <li key={entry.id}>
                <button type="button" className="fw-od-stillitem" onClick={() => onGo?.(entry)}>
                  <span className="fw-od-stillname">
                    <strong>{entry.label}</strong>
                    {entry.what ? <span className="fw-od-quiet">{entry.what}</span> : null}
                  </span>
                  <Tag tone="neutral">
                    <Hourglass size={12} aria-hidden /> {t('state.OPEN')}
                  </Tag>
                </button>
              </li>
            ))}
          </ul>
        ) : !noProducts ? (
          <p className="fw-od-quiet">{t('still.none')}</p>
        ) : null}
        <p className="fw-od-quiet">
          <Info size={14} aria-hidden /> {t('still.info')}
        </p>
      </section>
    </Card>
  )
}
