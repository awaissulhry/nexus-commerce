'use client'

import { StoreThumbnail } from '../../store-address/StoreThumbnail' // PR-14 (OFF-08 fix 1): never an expired file address
import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Check, Lock, MoreHorizontal, Pencil } from 'lucide-react'
import { Button, Input, Pill, Tooltip } from '@nexus/ui/primitives'
import { Menu } from '@nexus/ui/components'
import type { Locale } from '../../i18n/locales'
import { typedPlain } from '../../i18n/typed-decimal'
import { Listbox, Modal, Textarea } from '../../i18n/ds-parts'
import type { Translate } from '../../i18n/messages'
import { WISHES, linePicture, ownColumn, sameOf, say, takeOf, type ColumnId, type Door, type ReasonOption, type SheetCase, type SheetLine } from '../model'
import { AmountValue, NOTE_MAX, Photos, SameValue, caseNameOf, draftOf, draftSeen, draftWords, reasonSays, editKindOf, heldOf, lineFullWords, rowItemsOf, takeWords, wishWordsOf, RowPhotos, type EditKind, type OpenPhotos, type RowHands } from './ReturnsGridCells'
import { sized } from '../../size'

/**
 * s4 (N28) — the returns sheet on a phone (its own room under 640 px, session 2's rule): ONE card per row — the row's main photo, its item and
 * "Your order 13 · Row 1 of 3", ⋯; the fields two by two (Pieces, Reason, You want, Your amount · Same?, Factory amount); its photos. The
 * case is a slim heading above its rows (number, status, next step, ⋯), not a card. Every act of the grid is here too: a field that may
 * change is a button that opens one small window, a held one carries a lock that says why, ⋯ is the grid's own menu (`rowItemsOf`), and the
 * ✓ is the card's full-width button in words. Words wrap, never cut.
 */
export interface ReturnsCardsProps {
  readonly cases: readonly SheetCase[]
  readonly door: Door
  readonly t: Translate
  readonly locale: Locale
  readonly hands: RowHands
  readonly onPhotos?: OpenPhotos
  readonly onEdit: (item: SheetCase, line: SheetLine, column: ColumnId) => void
  readonly caseMark?: ((item: SheetCase) => ReactNode) | undefined
}

export function ReturnsCards(props: ReturnsCardsProps) {
  const { cases, door, t, locale, hands } = props
  return (
    <div className="fw-rgr-cards">
      {cases.map((item) => (
        <section key={item.key} className="fw-rgr-group" aria-label={caseNameOf(item, t)}>
          <header className="fw-rgr-group-head">
            <span className="fw-rgr-group-title">
              <Link href={item.href} className="fw-rgr-card-title">
                {caseNameOf(item, t)}
              </Link>
              {props.caseMark?.(item)}
              <Pill tone={item.status.tone}>{say(item.status.words, locale)}</Pill>
              {item.late ? <Pill tone="danger">{t('late')}</Pill> : null}
              <span className="fw-prs-grow" />
              <More label={t('act.moreCase', { number: caseNameOf(item, t) })} items={rowItemsOf(hands, { key: item.key, kind: 'P', item, line: null })} />
            </span>
            <span className="fw-rgr-card-sub">
              {[
                item.yourRef ? `${t(`item.yourRef.${door}`)} ${item.yourRef}` : null,
                door === 'office' ? item.customer?.name : null,
                item.readOnly ? `${t(item.kind === 'REPAIR' ? 'item.repair' : 'item.claim')} · ${t('item.ownPage')}` : null,
                ...(item.readOnly && item.lines[0] ? [lineFullWords(item.lines[0], locale), say(item.lines[0].reason.words, locale)] : []),
                item.wish ? say(item.wish, locale) : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
            {door === 'office' && item.note ? <span className="fw-rgr-card-sub">{t('item.noteTip', { note: item.note })}</span> : null}
            {item.next && (
              <span className="fw-rgr-card-next">
                {item.next.yours ? <b className="fw-rgr-yours">{t(`next.yours.${door}`)} </b> : null}
                {say(item.next.words, locale)}
              </span>
            )}
            {item.photos.length > 0 && (
              <span className="fw-rgr-card-photos">
                <Photos photos={item.photos} label={caseNameOf(item, t)} limit={4} onOpen={props.onPhotos ? () => props.onPhotos?.(item, null, 0) : undefined} openWords={caseNameOf(item, t)} />
              </span>
            )}
          </header>
          {item.readOnly ? null : item.lines.map((line) => <RowCard key={line.id} {...props} item={item} line={line} />)}
        </section>
      ))}
    </div>
  )
}

function More({ label, items }: { label: string; items: ReturnType<typeof rowItemsOf> }) {
  return <Menu touch align="right" label={<MoreHorizontal size={18} aria-hidden />} items={items} triggerProps={{ className: 'nds-btn icon quiet', 'aria-label': label, title: label }} />
}

function RowCard({ item, line, door, t, locale, hands, onPhotos, onEdit }: ReturnsCardsProps & { readonly item: SheetCase; readonly line: SheetLine }) {
  const money = line.money
  const take = takeOf(door, line)
  const ctx = { door, t, locale }
  const own = ownColumn(door)
  const field = (column: ColumnId, what: string, value: ReactNode) => <Field column={column} what={what} value={value} item={item} line={line} door={door} t={t} locale={locale} onEdit={onEdit} />
  return (
    <article className="fw-rgr-card" aria-label={`${caseNameOf(item, t)}, ${t('photos.name', { place: line.place })}`}>
      <div className="fw-rgr-card-head">
        <StoreThumbnail key={linePicture(line)} src={linePicture(line)} alt="" hoverPreview={false} />
        <span className="fw-rgr-card-words">
          <span className="fw-rgr-card-row-title">
            {line.free ? (
              <>
                <span className="fw-rgr-free">{t('item.free')}</span>
                {field('item', t('col.item'), line.item.description)}
              </>
            ) : (
              [line.item.description, sized(line.item.size)].filter(Boolean).join(' · ')
            )}
          </span>
          <span className="fw-rgr-card-sub">{[line.free ? t(`item.freeWords.${door}`) : line.item.order ? say(line.item.order.label, locale) : null, t('id.row', { place: line.place, count: item.lines.length })].filter(Boolean).join(' · ')}</span>
        </span>
        <More label={t('act.moreRow', { place: line.place })} items={rowItemsOf(hands, { key: line.id, kind: 'C', item, line })} />
      </div>
      <dl className="fw-rgr-card-fields">
        <div>
          <dt>{t('col.pieces')}</dt>
          <dd>{field('pieces', t('col.pieces'), line.pieces)}</dd>
        </div>
        <div>
          <dt>{t('col.reason')}</dt>
          <dd>
            {field('reason', t('col.reason'), say(line.reason.words, locale))}
            {line.reasonNote ? <span className="fw-rgr-card-sub">{line.reasonNote}</span> : null}
          </dd>
        </div>
        <div>
          <dt>{t(`col.wish.${door}`)}</dt>
          <dd>{field('wish', t(`col.wish.${door}`), say(line.wish.words, locale))}</dd>
        </div>
        {line.received !== null && (
          <div>
            <dt>{t('col.received')}</dt>
            <dd>{t('received', { received: line.received, pieces: line.pieces })}</dd>
          </div>
        )}
        {line.decision && (
          <div>
            <dt>{t('col.decision')}</dt>
            <dd>{say(line.decision, locale)}</dd>
          </div>
        )}
        {money !== null && (
          <>
            <div>
              <dt>{`${t(`col.brand.${door}`)} · ${t('col.same').toLocaleLowerCase(locale)}`}</dt>
              <dd className="fw-rgr-card-same">
                {own === 'brand' ? field('brand', t(`col.brand.${door}`), <AmountValue side="brand" line={line} ctx={ctx} />) : <AmountValue side="brand" line={line} ctx={ctx} />}
                <SameValue same={sameOf(money)} ctx={ctx} onOpen={money.match === 'NONE' ? undefined : () => hands.onAmounts(item, line)} />
              </dd>
            </div>
            <div>
              <dt>{t('col.factory')}</dt>
              <dd className="fw-rgr-card-same">{own === 'factory' ? field('factory', t('col.factory'), <AmountValue side="factory" line={line} ctx={ctx} />) : <AmountValue side="factory" line={line} ctx={ctx} />}</dd>
            </div>
          </>
        )}
      </dl>
      <div className="fw-rgr-card-photos">
        <RowPhotos item={item} line={line} limit={4} t={t} onPhotos={onPhotos} />
        {line.photos.length === 0 && <span className="fw-prs-muted">{t('photos.none')}</span>}
      </div>
      {take !== null && (
        <Button variant="primary" touch wrap className="fw-rgr-card-take" onClick={() => hands.onTake(item, line, take)}>
          <Check size={16} aria-hidden />
          {takeWords(ctx, line, take)}
        </Button>
      )}
    </article>
  )
}

/** A field of the card: a button that opens its one small window; held: its value and a lock that says why (hover, focus, tap). */
function Field({ column, what, value, item, line, door, t, locale, onEdit }: { column: ColumnId; what: string; value: ReactNode; item: SheetCase; line: SheetLine; door: Door; t: Translate; locale: Locale; onEdit: ReturnsCardsProps['onEdit'] }) {
  if (editKindOf(door, column, item, line) === null) return <>{value}</>
  const held = heldOf(door, locale, column, item, line)
  if (held !== null)
    return (
      <Tooltip portal label={held}>
        <span className="fw-rgr-held" tabIndex={0} aria-description={held}>
          {value}
          <Lock size={11} aria-hidden />
        </span>
      </Tooltip>
    )
  return (
    <button type="button" className="fw-rgr-edit" aria-label={t('edit.change', { what, place: line.place })} onClick={() => onEdit(item, line, column)}>
      <span>{value}</span>
      <Pencil size={12} aria-hidden />
    </button>
  )
}

/** One field of a row in a small window (the phone's way to type a cell): the same meaning, refusals and ONE write as the grid's cell. */
export interface EditRowWindowProps {
  readonly door: Door
  readonly kind: EditKind
  readonly what: string
  readonly line: SheetLine
  readonly reasons: readonly ReasonOption[]
  readonly t: Translate
  readonly locale: Locale
  /** `note`: the words of a reason that needs them. Null: saved (the window closes); else the refusal. */
  readonly onSave: (raw: string, note: string | null) => Promise<string | null>
  readonly onClose: () => void
}

export function EditRowWindow({ door, kind, what, line, reasons, t, locale, onSave, onClose }: EditRowWindowProps) {
  // What the row says now, and what this person knows it to say: somebody else may write the same field while the window is open.
  const draft = draftOf(kind, line, door)
  const seen = draftSeen(kind, line, door, locale)
  const [text, setText] = useState(seen)
  const [note, setNote] = useState(line.reasonNote ?? '')
  const both = (value: string, words: string | null): string => (kind === 'reason' ? reasonSays(value, words) : kind === 'amount' ? typedPlain(value) : value)
  const says = both(draft, line.reasonNote)
  const [known, setKnown] = useState(says)
  if (says !== known && both(text, note) === known) {
    // Nothing is typed yet: the window says what the row says.
    setKnown(says)
    setText(seen)
    setNote(line.reasonNote ?? '')
  }
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const needsNote = kind === 'reason' && (reasons.find((option) => option.code === text)?.needsNote ?? false)
  const held = busy ? t('busy') : needsNote && (note.trim() === '' || note.trim().length > NOTE_MAX) ? t('refused.note') : null
  const save = async () => {
    // Theirs is never written over unseen: said once, then Save writes what stands here.
    if (says !== known && says !== both(text, needsNote ? note : null)) {
      setKnown(says)
      setRefusal(t(draft === '' && kind !== 'wish' ? 'refused.emptiedHere' : 'refused.changedHere', { now: draftWords(kind, line, { door, t, locale }), go: t('edit.save') }))
      return
    }
    setBusy(true)
    setRefusal(null)
    const words = await onSave(text, needsNote ? note.trim() : null)
    setBusy(false)
    if (words === null) onClose()
    else setRefusal(words)
  }
  return (
    <Modal
      open
      size="sm"
      icon={Pencil}
      tone="blue"
      onClose={onClose}
      title={t('edit.title', { what, place: line.place })}
      footer={
        <>
          <Button onClick={onClose}>{t('edit.cancel')}</Button>
          <Button variant="primary" heldReason={held} onClick={() => void save()}>
            <Check size={14} aria-hidden />
            {t('edit.save')}
          </Button>
        </>
      }
    >
      <div className="fw-prs-win">
        {kind === 'words' ? (
          <Textarea rows={3} honourRows limit={300} aria-label={what} value={text} onChange={(event) => setText(event.target.value)} />
        ) : kind === 'wish' ? (
          <Listbox ariaLabel={what} width="100%" value={text} options={[{ value: '', label: wishWordsOf(null, t) }, ...WISHES.map((wish) => ({ value: wish, label: wishWordsOf(wish, t) }))]} onChange={setText} />
        ) : kind === 'reason' ? (
          <Listbox ariaLabel={what} width="100%" value={text} placeholder={t('edit.pick')} options={reasonOptionsOf(line, reasons, locale)} onChange={setText} />
        ) : (
          <Input
            touch
            inputMode={kind === 'pieces' ? 'numeric' : 'text'}
            className={kind === 'amount' ? 'fw-money-input' : undefined}
            aria-label={what}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => event.key === 'Enter' && held === null && void save()}
          />
        )}
        {kind === 'amount' ? <p className="fw-prs-muted fw-prs-win-line">{t('edit.amount')}</p> : null}
        {needsNote && (
          <label className="fw-rgr-why">
            <span className="fw-rgr-field-k">{t('note.label')}</span>
            <Textarea rows={3} honourRows limit={NOTE_MAX} value={note} onChange={(event) => setNote(event.target.value)} />
          </label>
        )}
        {refusal && (
          <p className="fw-rgr-refusal" role="alert">
            {refusal}
          </p>
        )}
      </div>
    </Modal>
  )
}

/** The reasons of the list, the row's own first while the list does not hold it (or was not read yet). */
export const reasonOptionsOf = (line: SheetLine, reasons: readonly ReasonOption[], locale: Locale): { value: string; label: string }[] => {
  const options = reasons.map((option) => ({ value: option.code, label: say(option.words, locale) }))
  return options.some((option) => option.value === line.reason.code) ? options : [{ value: line.reason.code, label: say(line.reason.words, locale) }, ...options]
}
