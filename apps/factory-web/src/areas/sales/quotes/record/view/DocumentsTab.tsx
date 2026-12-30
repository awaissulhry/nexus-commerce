'use client'

import type { ReactNode } from 'react'
import { ExternalLink, Link2 } from 'lucide-react'
import { Banner, Card, KeyValue } from '@nexus/ui/components'
import { PdfViewer } from '@nexus/ui/components/PdfViewer/index'
import { Button, Pill, SegmentedControl, Spinner, Tag } from '@nexus/ui/primitives'
import { formatDate, formatDateTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { pdfViewerLabels } from '../../../../../lib/pdf/labels'
import type { QuoteDetail } from '../../api'
import { linkSummary, money, percent, offerEnded } from '../../model'
import { PROOF_ID, type QuoteRecordActions, type QuoteRecordViewModel } from '../record-model'

const LINK_TONE = { LIVE: 'success', REVOKED: 'neutral', USED_UP: 'info', EXPIRED: 'warning' } as const
const DEPOSIT_TONE = { OPEN: 'warning', PAID: 'success', WAIVED: 'neutral', CANCELLED: 'neutral' } as const

/**
 * The sending half of Approval & sending (design `quote.docs.*`; B-TH-257: the old Documents tab, merged under the approval — R-1,
 * it does work): the quote's PDF — a draft's live preview in either language, made by the server (also in a new tab), or the
 * frozen PDF of the sent revision with its fingerprint —, the accept link and what it did, the acceptance's evidence
 * (append-only), the proofs and the deposit request made at acceptance. The record's files are in the docked thread's Files view.
 */
export function DocumentsTab({ quote, model, actions, proofs, depositActions }: { quote: QuoteDetail; model: QuoteRecordViewModel; actions?: QuoteRecordActions; /** B-W2b-165 (SAL-199): the proofs panel (record/proofs). */ proofs?: ReactNode; /** B-W2b-316: the deposit's pay-online page. */ depositActions?: ReactNode }) {
  const t = useT('sales')
  const shell = useT('shell')
  const locale = useLocale()
  const versions = model.versions.items ?? []
  const sent = versions.find((version) => version.sentAt !== null) ?? null
  const link = linkSummary(versions)
  const accepted = versions.find((version) => version.acceptance) ?? null
  const deposit = versions.find((version) => version.deposit)?.deposit ?? null
  const doc = model.document
  const title = t('docs.pdfTitle', { number: quote.number, revision: quote.currentRevision })

  return (
    <div className="fw-quo-stack">
      <Card padded>
        <div className="fw-quo-docs-head">
          <h2 className="fw-quo-h2">{t(doc.frozen ? 'docs.pdf.frozen' : 'docs.pdf.preview')}</h2>
          <span className="fw-quo-actions">
            {!doc.frozen && (
              <SegmentedControl
                ariaLabel={t('docs.language')}
                size="sm"
                value={model.previewLanguage}
                onChange={(value) => actions?.onPreviewLanguage?.(value === 'en' ? 'en' : 'it')}
                options={[
                  { value: 'it', label: t('languageName.it') },
                  { value: 'en', label: t('languageName.en') },
                ]}
              />
            )}
            {doc.openHref && (
              <Button size="sm" variant="quiet" asChild>
                <a href={doc.openHref} target="_blank" rel="noopener">
                  <ExternalLink size={14} aria-hidden /> {t('docs.newTab')}
                </a>
              </Button>
            )}
          </span>
        </div>
        {doc.frozen && sent ? (
          <p className="fw-quo-hint">
            {t('docs.sentLine', { at: formatDateTime(sent.sentAt!, { locale }), sha: (sent.documentSha256 ?? '').slice(0, 12) })}
          </p>
        ) : (
          <p className="fw-quo-hint">{t('docs.previewNote')}</p>
        )}
        {doc.problem ? (
          <Banner tone="warning" title={t(doc.problem)} />
        ) : doc.src ? (
          <PdfViewer src={doc.src} title={title} fileName={`${quote.number}-v${quote.currentRevision}.pdf`} labels={pdfViewerLabels(shell)} height="min(70vh, 760px)" />
        ) : (
          <p className="fw-quo-hint" role="status">
            <Spinner size={14} /> {t('docs.loading')}
          </p>
        )}
      </Card>

      {proofs}

      <div className="fw-quo-cards">
        <Card padded>
          <h2 className="fw-quo-h2">
            <Link2 size={16} aria-hidden /> {t('docs.link.title')}
          </h2>
          {!link ? (
            <p className="fw-quo-hint">{t('docs.link.none')}</p>
          ) : (
            <>
              <KeyValue
                dense
                labelCase="sentence"
                items={[
                  { label: t('docs.link.state'), value: <Pill tone={LINK_TONE[link.state]}>{t(`link.state.${link.state}`)}</Pill> },
                  { label: t('docs.link.version'), value: t('record.versionChip', { revision: link.revision }) },
                  { label: t('docs.link.to'), value: link.email ?? '—' },
                  { label: t('docs.link.until'), value: formatDateTime(link.expiresAt, { locale }) },
                ]}
              />
              <p className="fw-quo-hint">{t('docs.link.never')}</p>
              {/* F-CQ-204 (Q1-B2): not drawn without the right to send AND the price grain (a new link mails the priced PDF). */}
              {quote.current.status === 'SENT' && model.can.send && model.grains.price && (
                <div>
                  <Button size="sm" heldReason={offerEnded(quote, model.today) ? t('action.newLinkEnded') : null} onClick={() => actions?.onDialog?.('newLink')}>
                    {t('action.newLink')}
                  </Button>
                </div>
              )}
            </>
          )}
        </Card>

        <Card padded>
          <h2 id={PROOF_ID} className="fw-quo-h2 fw-quo-proof">{t('docs.evidence.title')}</h2>
          {!accepted?.acceptance ? (
            <p className="fw-quo-hint">{t('docs.evidence.none')}</p>
          ) : (
            <KeyValue
              dense
              labelCase="sentence"
              items={[
                ...(accepted.writtenDown
                  ? [
                      { label: t('docs.evidence.saidBy'), value: t('theirAnswer.saidLine', { name: accepted.writtenDown.name, how: t(`theirAnswer.said.${accepted.writtenDown.way}`), on: formatDate(accepted.writtenDown.on, { locale }) }) },
                      { label: t('docs.evidence.writtenBy'), value: `${accepted.writtenDown.by ?? '—'}, ${formatDateTime(accepted.writtenDown.at, { locale })}` },
                    ]
                  : [
                      { label: t('docs.evidence.signer'), value: accepted.acceptance.signerName },
                      { label: t('docs.evidence.at'), value: formatDateTime(accepted.acceptance.acceptedAt, { locale }) },
                      { label: t('docs.evidence.channel'), value: t(`docs.evidence.channelOf.${accepted.acceptance.channel}`) },
                      { label: t('docs.evidence.email'), value: t(`docs.evidence.emailCheck.${accepted.acceptance.emailCheck ?? 'NOT_ASKED'}`) },
                    ]),
                {
                  label: t('docs.evidence.document'),
                  value: (
                    <span className="fw-quo-inline">
                      <code className="fw-quo-code">{accepted.acceptance.documentSha256.slice(0, 16)}…</code>
                      <Tag tone={accepted.acceptance.documentMatches ? 'success' : 'danger'}>{t(accepted.acceptance.documentMatches ? 'docs.evidence.matches' : 'docs.evidence.differs')}</Tag>
                    </span>
                  ),
                },
                { label: t('docs.evidence.terms'), value: accepted.acceptance.termsVersion ?? '—' },
                ...(accepted.acceptance.noWithdrawalAccepted ? [{ label: t('docs.evidence.noWithdrawal'), value: t('docs.evidence.noWithdrawalYes') }] : []),
              ]}
            />
          )}
        </Card>

        <Card padded>
          <h2 className="fw-quo-h2">{t('docs.deposit.title')}</h2>
          {!deposit ? (
            <p className="fw-quo-hint">{t(quote.current.depositAmount ? 'docs.deposit.atAcceptance' : 'docs.deposit.none')}</p>
          ) : (
            <KeyValue
              dense
              labelCase="sentence"
              items={[
                { label: t('docs.deposit.status'), value: <Pill tone={DEPOSIT_TONE[deposit.status]}>{t(`docs.deposit.state.${deposit.status}`)}</Pill> },
                { label: t('docs.deposit.amount'), value: model.grains.price ? money(deposit.amount, deposit.currency, locale) : t('summary.noPrice') },
                { label: t('docs.deposit.kind'), value: `${t(`depositKind.${deposit.kind}`)}${deposit.depositPct ? ` · ${percent(deposit.depositPct, locale)}` : ''}` },
                { label: t('docs.deposit.due'), value: formatDate(`${deposit.dueDate}T12:00:00Z`, { locale }) },
                { label: t('docs.deposit.fiscal'), value: t(`docs.deposit.fiscalDoc.${deposit.fiscalDocument}`) },
              ]}
            />
          )}
          {depositActions}
        </Card>
      </div>
    </div>
  )
}
