'use client'

import type { ReactNode } from 'react'
import { Check, FileText, History } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Pill } from '@nexus/ui/primitives'
import { AnswerLine, PartReading, Quiet, Section } from '../../../../../lib/record-sections/Kit'
import { revisionWords } from '../../list/list-model'
import { useWords } from '../../../changes/parts'
import type { StyleView } from '../../api'
import { draftOf, releasedOf } from '../../model'
import { useProductWords } from '../../record/product-words'
import { REVISION_FLAG_TONE, type Read, type RevisionLine } from '../model'
import { shortDay } from '../history-model'
import { VERSIONS_NS } from '../../release/model'
import { useT } from '../../../../../lib/i18n/provider'

/**
 * owr-s4-8 step 3 (G4, walks 64 and 66; design prototype prod.js, the Versions & changes branch) — the parts of the design's face that
 * the office and sales share: the answer line ("Rev 1 released · Rev 2 draft. A released revision is frozen. A change goes into the next
 * revision.") and "Revisions" (history, blue, count; one row per revision, newest first: "Revision n", "<person> · <day>" and why it
 * changed, the flag Draft / Released / Replaced). "Changes asked" is AsksSection; today's parts stand in the tab's closed "More".
 */
export function VersionsAnswer({ style }: { style: StyleView }) {
  const { t, tp } = useProductWords()
  const words = revisionWords({ releasedRevision: releasedOf(style.revisions)?.revision ?? null, draftRevision: draftOf(style.revisions)?.revision ?? null })
  return (
    <AnswerLine icon={<History size={16} />} tone="blue">
      <b>{words.length > 0 ? `${words.map((entry) => tp(entry.key, entry.params)).join(' · ')}.` : t('versions.noRevision')}</b> {t('versions.answer')}
    </AnswerLine>
  )
}

export function RevisionsSection({ lines, onRetry, again }: { lines: Read<readonly RevisionLine[]>; onRetry?: () => void; /** "Go back to this one", on a version that is not in use any more. */ again?: (version: RevisionLine) => ReactNode }) {
  const { t } = useProductWords()
  const tv = useT(VERSIONS_NS)
  const { say, locale } = useWords()
  const rows = lines.status === 'ready' ? lines.value : []
  return (
    <Section id="pd-vr-revisions" icon={<History />} tone="blue" count={rows.length || null} title={t('versions.revisions.title')} info={<p>{t('versions.revisions.info')}</p>}>
      {lines.status === 'idle' || lines.status === 'loading' ? (
        <PartReading rows={2} />
      ) : lines.status === 'error' ? (
        <Banner
          tone="danger"
          title={tv('failed.versions')}
          action={
            <Button size="sm" variant="quiet" onClick={() => onRetry?.()}>
              {tv('base.retry')}
            </Button>
          }
        />
      ) : rows.length === 0 ? (
        <Quiet>{t('versions.noRevision')}</Quiet>
      ) : (
        <ul className="fw-pd-reqs" aria-label={t('versions.revisions.title')}>
          {rows.map((row) => (
            <li key={row.id} className="fw-pd-req">
              {row.status === 'DRAFT' ? <FileText size={14} aria-hidden /> : <Check size={14} aria-hidden />}
              <span className="fw-pd-req-text">
                <b>{t('versions.revisions.rev', { revision: row.revision })}</b>
                {/* owr-s4-14b (SP-22 / SP-23; prod.js:109 `fmtT(r.t).slice(0, 5)`): the day as the design, "17/10". */}
                <small>{[row.who === null ? null : 'name' in row.who ? row.who.name : say(row.who), shortDay(row.at, locale), row.note].filter(Boolean).join(' · ')}</small>
              </span>
              {row.status === 'OBSOLETE' && again?.(row)}
              <Pill tone={REVISION_FLAG_TONE[row.status]}>{t(`versions.flag.${row.status}`)}</Pill>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}
