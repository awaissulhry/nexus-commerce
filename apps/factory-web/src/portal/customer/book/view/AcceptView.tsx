'use client'

import { FileText, Lock, ShieldCheck } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { Card } from '@nexus/ui/components'
import { useT } from '../../../../lib/i18n/provider'
import type { Agreement } from '../api'
import { BOOK_NS } from '../model'

/**
 * owr-s3-2 step 4 — the area stays CLOSED until the brand accepts the processing agreement (GDPR art. 28; plan § 4 item 2, R3 decision
 * 6 a). No prototype design draws it (look row C-10, kept): it is the book's lock note made a card — what the book is, who accepts (once,
 * for the company, logged by the server with who and when), and the agreement's text. The TEXT is not ours to write: until the factory's
 * privacy adviser gives it, the card says so (`accept.placeholder`), and it names a version only of a real text; the server lets the
 * placeholder be accepted only on a local test stack (FACTORY_ENV=local, lead 68), so elsewhere no button shows. Nothing of the book is
 * read before the yes.
 */
export function AcceptView({ agreement, company, admins, busy, refused, onAccept }: { agreement: Agreement; company: string; admins: readonly string[]; busy: boolean; refused: string | null; onAccept: () => void }) {
  const t = useT(BOOK_NS)
  return (
    <div className="fw-bk-accept">
      <Card padded>
        <div className="fw-book-accept-body">
          <div className="fw-book-accept-head">
            <span className="fw-book-micon fw-book-tone-emerald" aria-hidden>
              <Lock size={20} />
            </span>
            <h2 className="fw-book-accept-h">{t('accept.title')}</h2>
          </div>
          <p>{t('accept.lead')}</p>
          <p className="fw-book-muted">{t('accept.body')}</p>
          <section className="fw-book-accept-text" aria-label={t('accept.text')}>
            <div className="fw-book-accept-texthead">
              <FileText size={16} aria-hidden />
              <b>{t('accept.text')}</b>
              {/* Until the adviser's text is in there is no version to name. */}
              {agreement.final ? <span className="fw-book-small is-muted">{t('accept.version', { version: agreement.textVersion })}</span> : null}
            </div>
            <p className="fw-book-muted">{t('accept.placeholder')}</p>
          </section>
          {refused ? (
            <p className="fw-book-refused" role="alert">
              {refused}
            </p>
          ) : null}
          <div className="fw-book-accept-foot">
            {agreement.mayAccept ? (
              <Button variant="primary" onClick={onAccept} heldReason={busy ? t('grid.saving') : null}>
                <ShieldCheck size={16} aria-hidden />
                {company ? t('accept.go', { company }) : t('accept.goShort')}
              </Button>
            ) : agreement.final ? (
              <p className="fw-book-muted">{admins.length > 0 ? t('accept.notYou', { admins: admins.join(', ') }) : t('accept.notYouNobody')}</p>
            ) : null}
          </div>
        </div>
      </Card>
    </div>
  )
}
