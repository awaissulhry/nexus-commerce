'use client'

import type { Ref } from 'react'
import { AlertCircle, FileText, Paperclip } from 'lucide-react'
import { Banner, Card, EmptyState } from '@nexus/ui/components'
import { Button, Skeleton } from '@nexus/ui/primitives'
import type { FileState } from '../../../customer/answers/use-files'
import type { Claim, ClaimAnswer, ClaimFile, ClaimLine } from '../api'
import { answersFor, asksMore, claimsHref, fileHref, isPicture, standsAt, stateTone } from '../model'
import type { AnswerState } from '../use-answer'
import { useClaimWords } from '../words'
import { AnswerDialog, type AnswerDialogActions, type AnswerDialogModel } from './AnswerDialog'
import { FootWaits } from '../../../shell/FootWaits'
import '../claims.css'

/**
 * One claim as the supplier reads it: where it stands, what is wrong with which goods, the pictures and papers, and the answer: what we ask for first, the
 * other way second, no last. While it waits for the person it holds nothing but that; answered, it says what was said and when.
 */
export interface ClaimViewModel {
  readonly state: 'loading' | 'error' | 'missing' | 'ready'
  readonly claim: Claim | null
  readonly prefix: string
  readonly answer: AnswerState
  /** Why the buttons wait (a preview, no connection), in words; null: they act. */
  readonly held: string | null
  /** The person reads the claim and may not answer it: who can. Null: they may, or nobody needs to. */
  readonly others: string | null
  readonly dialog: AnswerDialogModel | null
  readonly pictureOf: (file: ClaimFile) => FileState | null
}

export interface ClaimActions {
  readonly onRetry?: () => void
  readonly onAnswer?: (answer: ClaimAnswer) => void
  readonly onAgain?: () => void
  readonly onPicture?: (file: ClaimFile) => void
  readonly dialog?: AnswerDialogActions
}

export function ClaimView({ model, actions, answerRef }: { readonly model: ClaimViewModel; readonly actions?: ClaimActions; readonly answerRef?: Ref<HTMLElement> }) {
  const words = useClaimWords()
  const { t, day, at, say } = words
  const { claim } = model
  if (model.state === 'missing')
    return (
      <div className="fw-psc">
        <EmptyState
          icon={<AlertCircle size={24} aria-hidden />}
          title={t('claim.missing')}
          description={t('claim.missingBody')}
          action={
            <Button asChild>
              <a href={claimsHref(model.prefix)}>{t('claim.toList')}</a>
            </Button>
          }
        />
      </div>
    )
  if (model.state === 'error' && !claim)
    return (
      <div className="fw-psc">
        <EmptyState icon={<AlertCircle size={24} aria-hidden />} title={t('claim.failed')} description={t('list.failedBody')} action={<Button onClick={() => actions?.onRetry?.()}>{t('state.retry')}</Button>} />
      </div>
    )
  if (!claim)
    return (
      <div className="fw-psc" role="status" aria-busy="true" aria-label={t('state.loading')}>
        <FootWaits />
        <Skeleton height={48} />
        <Skeleton height={160} />
        <Skeleton height={96} />
      </div>
    )
  const pictures = claim.files.filter((file) => file.ready && isPicture(file))
  const papers = claim.files.filter((file) => !pictures.includes(file))
  const locale = words.locale === 'it' ? 'it' : 'en'
  const facts: readonly (readonly [string, string])[] = [
    ...(claim.delivery ? [[t('claim.delivery'), claim.delivery.day ? t('claim.numberDay', { number: claim.delivery.number, day: day(claim.delivery.day) }) : claim.delivery.number] as const] : []),
    ...(claim.order ? [[t('claim.order'), claim.order.number] as const] : []),
    ...(claim.sentAt ? [[t('claim.sent'), day(claim.sentAt)] as const] : []),
    ...(claim.goodsBack ? [[t('claim.goods'), claim.returnNote ? t('claim.goodsBackOn', { number: claim.returnNote.number }) : t('claim.goodsBack')] as const] : []),
  ]
  return (
    <div className="fw-psc">
      <Banner tone={stateTone(claim.state)} title={say(standsAt(claim, day))}>
        {claim.answer ? [claim.state === 'WAITS_YOU' ? t(`claim.before.${claim.answer.said}`) : null, t('claim.saidAt', { at: at(claim.answer.at) }), claim.answer.words ? t('claim.quote', { words: claim.answer.words }) : null].filter(Boolean).join(' ') : null}
      </Banner>
      {claim.state !== 'WAITS_YOU' && model.answer.state === 'failed' ? <Banner tone="info" title={t(model.answer.key)} /> : null}
      <Card padded className="fw-psc-card">
        <h2 className="fw-psc-h2">{claim.what?.[locale] ?? t('claim.whatIsWrong')}</h2>
        {claim.words ? <p className="fw-psc-words">{claim.words}</p> : null}
        <ul className="fw-psc-lines" aria-label={t('claim.lines')}>
          {claim.lines.map((line) => (
            <Line key={line.id} line={line} />
          ))}
        </ul>
        <dl className="fw-psc-facts">
          {facts.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </Card>
      {claim.files.length > 0 ? (
        <Card padded className="fw-psc-card">
          <h2 className="fw-psc-h2">{t(pictures.length > 0 ? 'files.title' : 'files.papers')}</h2>
          {pictures.length > 0 ? (
            <ul className="fw-psc-pictures" aria-label={t('files.pictures')}>
              {pictures.map((file, index) => (
                <li key={file.id}>
                  <Picture file={file} state={model.pictureOf(file)} label={t('files.openPicture', { n: index + 1, count: pictures.length })} onOpen={() => actions?.onPicture?.(file)} />
                </li>
              ))}
            </ul>
          ) : null}
          {papers.length > 0 ? (
            <ul className="fw-psc-plain" aria-label={t('files.papers')}>
              {papers.map((file) => (
                <li key={file.id}>
                  {file.ready ? (
                    <a className="fw-psc-paper" href={fileHref(file.id)} target="_blank" rel="noreferrer">
                      <PaperName file={file} />
                    </a>
                  ) : (
                    <span className="fw-psc-paper">
                      <PaperName file={file} /> <span className="fw-psc-quiet">{t('files.checking')}</span>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      ) : null}
      {claim.state === 'WAITS_YOU' ? <AnswerCard claim={claim} model={model} actions={actions} answerRef={answerRef} /> : null}
      {model.dialog ? <AnswerDialog model={model.dialog} actions={actions?.dialog} /> : null}
    </div>
  )
}

function PaperName({ file }: { readonly file: ClaimFile }) {
  const { t } = useClaimWords()
  const letter = file.kind === 'LETTER'
  return (
    <>
      {letter ? <FileText size={16} aria-hidden /> : <Paperclip size={16} aria-hidden />}
      <span>{letter ? t('files.letter') : file.name}</span>
      {file.kind === 'YOURS' ? <span className="fw-psc-quiet">{t('files.yours')}</span> : null}
    </>
  )
}

function Line({ line }: { readonly line: ClaimLine }) {
  const { t, qty } = useClaimWords()
  const ids = [
    line.colour,
    line.yourCode ? t('claim.yourCode', { code: line.yourCode }) : line.code ? t('claim.ourCode', { code: line.code }) : null,
    line.yourLot ? t('claim.yourLot', { lot: line.yourLot }) : null,
    line.yourHide ? t('claim.yourHide', { hide: line.yourHide }) : null,
  ].filter((part): part is string => Boolean(part))
  return (
    <li className="fw-psc-line">
      <span className="fw-psc-line-main">
        <span className="fw-psc-line-name">{line.name}</span>
        {ids.length > 0 ? <span className="fw-psc-quiet">{ids.join(' · ')}</span> : null}
        {line.words ? <span>{line.words}</span> : null}
      </span>
      <span className="fw-psc-line-qty">{qty(line.quantity, line.uom)}</span>
    </li>
  )
}

function Picture({ file, state, label, onOpen }: { readonly file: ClaimFile; readonly state: FileState | null; readonly label: string; readonly onOpen: () => void }) {
  return (
    <button type="button" className="fw-psc-picture" aria-label={label} onClick={onOpen}>
      {state?.state === 'picture' ? <img src={state.url} alt="" /> : state?.state === 'error' ? <span className="fw-psc-quiet">{file.name}</span> : <Skeleton height="100%" />}
    </button>
  )
}

function AnswerCard({ claim, model, actions, answerRef }: { readonly claim: Claim; readonly model: ClaimViewModel; readonly actions?: ClaimActions; readonly answerRef?: Ref<HTMLElement> }) {
  const { t } = useClaimWords()
  const { answer } = model
  const waits = answer.state === 'soon' ? t('answer.soon') : answer.state === 'going' ? t('answer.going') : model.held
  return (
    <Card padded className="fw-psc-card">
      <section ref={answerRef} tabIndex={-1} className="fw-psc-answer" aria-labelledby="fw-psc-answer-title">
        <h2 id="fw-psc-answer-title" className="fw-psc-h2">
          {t('answer.title')}
        </h2>
        {!claim.canAnswer ? (
          <p className="fw-psc-words">{model.others ?? t('answer.mayNot')}</p>
        ) : (
          <>
            {answer.state === 'failed' ? (
              <Banner
                tone="danger"
                title={t(answer.key)}
                action={
                  answer.again ? (
                    <Button size="sm" onClick={() => actions?.onAgain?.()}>
                      {t('state.retry')}
                    </Button>
                  ) : undefined
                }
              />
            ) : null}
            <div className="fw-psc-answers">
              {answersFor(claim.asked).map((kind, index) => (
                <Button key={kind} variant={index === 0 ? 'primary' : 'secondary'} heldReason={waits} onClick={() => actions?.onAnswer?.(kind)} {...(asksMore(kind) ? { 'aria-haspopup': 'dialog' as const } : {})}>
                  {t(`answer.${kind}`)}
                </Button>
              ))}
            </div>
            <p className="fw-psc-quiet" role="status">
              {answer.state === 'soon' ? t('answer.soon') : answer.state === 'going' ? t('answer.going') : t('answer.hint')}
            </p>
          </>
        )}
      </section>
    </Card>
  )
}
