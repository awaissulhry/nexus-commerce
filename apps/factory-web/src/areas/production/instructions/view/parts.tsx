'use client'

import { StoreImage } from '../../../../lib/store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { StoreVideo } from '../../../../lib/store-address/StoreMedia' // FR-10 (R3 #4): never a dead file address in a <video>
import type { ReactNode } from 'react'
import { ImageOff, Play } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Pill, Tag } from '@nexus/ui/primitives'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { formatTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { instructionIcon } from '../../../../lib/production/instruction-icons'
import { WithMessages } from '../../../../record-panels/i18n'
import type { WaitingLook } from '../../../_shared/record-frame/pattern-m'
import type { VersionStatus } from '../api'
import { NAMESPACES, NS, languageName, type Notice, type Phrase } from '../model'
import { Kbd } from '../../../../lib/keys/keys'
import '../instructions.css'

/**
 * The parts Work instructions draws (the list, the record, its floor preview and PDF tabs), from design-system parts only;
 * nothing here fetches. The list draws a head row; the record sits on the shared record frame (owr-b-5c, D12: the design band
 * in the shell's band row, its link tabs first in the body — the pattern-M parts of areas/_shared/record-frame/pattern-m.tsx, owr-b-19).
 */

/** The page's catalogue plus the list frame's words. */
export function InstructionsMessages({ children }: { children?: ReactNode }) {
  return <WithMessages namespaces={[...NAMESPACES, 'shell']}>{children}</WithMessages>
}

/** A phrase in the page's words ('' for none). */
export function useSay(): (phrase: Phrase | null | undefined) => string {
  const t = useT(NS)
  return (phrase) => (phrase ? t(phrase.key, phrase.params) : '')
}

export const STATUS_TONE: Readonly<Record<VersionStatus, 'success' | 'info' | 'neutral' | 'warning'>> = { DRAFT: 'info', PUBLISHED: 'success', SUPERSEDED: 'neutral', DISCARDED: 'warning' }

/** A version's state as a pill: its word and a tone (never colour alone). */
export function VersionPill({ status, number }: { status: VersionStatus; number?: number }) {
  const t = useT(NS)
  return (
    <Pill tone={STATUS_TONE[status]} size="sm">
      {number === undefined ? t(`status.${status}`) : t('version.pill', { number, status: t(`status.${status}`) })}
    </Pill>
  )
}

/** "Updated 10:42" (or "Not read yet"), announced politely. */
export function Freshness({ asOf }: { asOf: string | null }) {
  const t = useT(NS)
  const locale = useLocale()
  return (
    <span className="fw-wi-hint" role="status">
      {asOf ? t('common.updated', { time: formatTime(asOf, { locale }) }) : t('common.notYet')}
    </span>
  )
}

/** A list page's head: one plain sentence, the freshness, the actions (primary last). */
export function PageHead({ intro, status, actions }: { intro: ReactNode; status?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="fw-wi-head">
      <div className="fw-wi-head-text">
        <p className="fw-wi-hint">{intro}</p>
        {status}
      </div>
      {actions && <div className="fw-wi-actions">{actions}</div>}
    </div>
  )
}

/** One notice at a time (the most serious first), with Dismiss. */
export function NoticeBanner({ notice, onDismiss }: { notice: Notice | null | undefined; onDismiss?: () => void }) {
  const t = useT(NS)
  if (!notice) return null
  return (
    <Banner
      tone={notice.tone}
      title={t(notice.key, notice.params)}
      action={
        onDismiss ? (
          <Button size="sm" variant="quiet" onClick={onDismiss}>
            {t('common.dismiss')}
          </Button>
        ) : undefined
      }
    />
  )
}

/**
 * owr-b-19 (19.1): how a work instruction draws before it is read — on the shared pattern-M part (`RecordWaiting`,
 * areas/_shared/record-frame/pattern-m.tsx), in the instruction's words (`record.state.<state>.*`) and classes.
 */
export const INSTRUCTION_WAITING: WaitingLook = { ns: NS, hint: 'fw-wi-hint fw-wi-inline', stack: 'fw-wi-skeleton', skeletonWidth: 240 }

/** The page's keys in one dialog (`?`): a `lists` key (`keys.open`) or the page's own words. */
export function KeysDialog({ keys, onClose }: { keys: ReadonlyArray<{ keys: readonly string[]; does: string }>; onClose: () => void }) {
  const t = useT(NS)
  const lists = useT('lists')
  return (
    <Modal open onClose={onClose} title={t('keys.title')} size="sm">
      <dl className="fw-wi-keymap">
        {keys.map((entry) => (
          <div key={entry.does} className="fw-wi-keymap-row">
            <dt>
              {entry.keys.map((key) => (
                <Kbd key={key}>{key}</Kbd>
              ))}
            </dt>
            <dd>{entry.does.startsWith('keys.') ? lists(entry.does) : entry.does}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  )
}

/** A step's icon (its word beside it for a screen reader), the plain mark for none. */
export function StepIcon({ icon, size = 18 }: { icon: string | null; size?: number }) {
  const t = useT(NS)
  const Icon = instructionIcon(icon)
  return (
    <span className="fw-wi-icon" data-none={icon ? undefined : 'true'}>
      <Icon size={size} aria-hidden />
      <span className="fw-wi-sr">{icon ? t(`icon.${icon}`) : t('icon.none')}</span>
    </span>
  )
}

/** The languages written, each a chip; the floor languages missing marked (word and mark, never colour alone). */
export function LanguageChips({ written, missing }: { written: readonly string[]; missing: readonly string[] }) {
  const t = useT(NS)
  const locale = useLocale()
  if (written.length === 0 && missing.length === 0) return <span className="fw-wi-hint">—</span>
  return (
    <span className="fw-wi-chips">
      {written.map((language) => (
        <Tag key={language} tone="neutral" title={languageName(language, locale)}>
          {language.toUpperCase()}
        </Tag>
      ))}
      {missing.map((language) => (
        <Tag key={`missing-${language}`} tone="warning" title={t('language.missingTitle', { language: languageName(language, locale) })}>
          {t('language.missingChip', { code: language.toUpperCase() })}
        </Tag>
      ))}
    </span>
  )
}

/**
 * A photo or a short video of a step: the picture whole (never cropped), a video muted and looping; without an address (no
 * files.read, still uploading, not read yet) its kind and name in words. FR-10 (R3 #4): the video through StoreVideo — a 60-second
 * address that died (the page open longer, the film asked again as it loops) is renewed, never handed to the element dead.
 */
export function MediaThumb({ kind, src, name, caption, large }: { kind: 'PHOTO' | 'VIDEO'; src: string | null | undefined; name: string; caption?: string | null; large?: boolean }) {
  const t = useT(NS)
  const label = caption || name
  return (
    <figure className="fw-wi-media" data-size={large ? 'large' : 'small'}>
      <div className="fw-wi-media-frame">
        {src ? (
          kind === 'VIDEO' ? (
            <StoreVideo src={src} muted loop autoPlay playsInline aria-label={t('media.videoOf', { name: label })} />
          ) : (
            <StoreImage src={src} alt={t('media.photoOf', { name: label })} />
          )
        ) : (
          <span className="fw-wi-media-none">
            {kind === 'VIDEO' ? <Play size={20} aria-hidden /> : <ImageOff size={20} aria-hidden />}
            <span>{t(kind === 'VIDEO' ? 'media.kind.VIDEO' : 'media.kind.PHOTO')}</span>
          </span>
        )}
      </div>
      {(caption || !src) && <figcaption className="fw-wi-hint">{caption || name}</figcaption>}
    </figure>
  )
}
