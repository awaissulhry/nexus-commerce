'use client'

import type { ReactElement } from 'react'
import { Check, FileText, MoreHorizontal, PackageOpen, Printer, RotateCcw, Truck, Warehouse } from 'lucide-react'
import { Card, Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button, Tag } from '@nexus/ui/primitives'
import { formatDateTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import type { CustomsPaper, Pieces, SentPart } from '../api'
import { customsActOf, goodsLine, PIECES_NS } from '../model'
import '../send-pieces.css'

/** What of a shipment lies in our warehouse, and what left it piece by piece: each with its paper and its way back. Draws its model. */
export interface SentPiecesActions {
  readonly onSend?: () => void
  readonly onPrint?: (part: SentPart) => void
  readonly onBack?: (part: SentPart) => void
  /** It came to the one it was for; false: that was said too early. */
  readonly onArrived?: (part: SentPart, arrived: boolean) => void
  /** Makes the paper of these pieces and opens it; one that is there opens. */
  readonly onCustoms?: (part: SentPart, paper: CustomsPaper) => void
  readonly onAsk?: (part: SentPart) => void
}

export function SentPiecesView({ facts, busy = false, onSend, onPrint, onBack, onArrived, onCustoms, onAsk }: SentPiecesActions & { readonly facts: Pieces; readonly busy?: boolean }): ReactElement | null {
  const t = useT(PIECES_NS)
  const locale = useLocale()
  if (!facts.warehouse || (facts.parts.length === 0 && facts.held !== null)) return null
  const count = (pieces: number) => t('pieces', { count: pieces })
  return (
    <Card padded>
      <section className="fw-sendpc-card" aria-labelledby="pieces-here">
        <div className="fw-sendpc-head">
          <h2 id="pieces-here">
            <Warehouse size={16} aria-hidden /> {facts.warehouse.name}
          </h2>
          <span>{facts.left > 0 ? t('card.left', { left: facts.left, all: facts.shipment.garments }) : t('card.none')}</span>
          {facts.may && facts.held === null ? (
            <Button size="sm" variant="primary" onClick={onSend}>
              <PackageOpen size={14} aria-hidden /> {t('open')}
            </Button>
          ) : null}
        </div>
        {facts.parts.length > 0 ? (
          <ul>
            {facts.parts.map((part) => {
              const back = part.takenBackAt !== null
              const act = customsActOf(facts, part)
              const items: MenuItemDef[] = [
                ...((part.note?.live || part.labelMissing) && !back ? [{ id: 'print', label: t('card.print'), icon: <Printer size={14} aria-hidden />, onSelect: () => onPrint?.(part) }] : []),
                ...(part.customs?.invoice && facts.customs.sees ? [{ id: 'customs', label: t('customs.open'), icon: <FileText size={14} aria-hidden />, onSelect: () => onCustoms?.(part, 'customs-invoice') }] : []),
                ...(part.customs?.postal && facts.customs.mine ? [{ id: 'postal', label: t('customs.postal'), icon: <FileText size={14} aria-hidden />, onSelect: () => onCustoms?.(part, 'postal-form') }] : []),
                ...(facts.may && !back && part.arrivedAt ? [{ id: 'not-there', label: t('card.notArrived'), icon: <RotateCcw size={14} aria-hidden />, onSelect: () => onArrived?.(part, false) }] : []),
                ...(facts.may && !back ? [{ id: 'back', label: t('card.back'), icon: <RotateCcw size={14} aria-hidden />, disabled: part.back !== null, description: part.back ? t(`why.${part.back.code}`) : undefined, onSelect: () => onBack?.(part) }] : []),
              ]
              return (
                <li key={part.id} className={back ? 'is-back' : undefined}>
                  <Truck size={16} aria-hidden />
                  <span className="fw-sendpc-words">
                    <strong>{goodsLine(part.goods, count)}</strong>
                    <small>
                      {[
                        part.package ? (part.package.seq === null ? t('pack.noNumber') : t('pack.name', { seq: part.package.seq })) : null,
                        [part.to.name, part.to.city].filter(Boolean).join(', '),
                        part.transportBy === 'CARRIER' ? [part.carrierName, part.trackingNumber].filter(Boolean).join(' ') : [t(`who.${part.transportBy}`), part.collectedByName].filter(Boolean).join(': '),
                        part.note ? t(part.note.live ? 'card.note' : 'card.noteGone', { number: part.note.number }) : null,
                        formatDateTime(part.takenBackAt ?? part.sentAt, { locale }),
                        part.arrivedAt ? t('card.arrivedAt', { at: formatDateTime(part.arrivedAt, { locale }) }) : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  </span>
                  {back ? <Tag>{t('card.isBack')}</Tag> : null}
                  {part.labelMissing ? (
                    <>
                      <Tag tone="danger">
                        <Printer size={12} aria-hidden /> {t('card.labelMissing')}
                      </Tag>
                      <Button size="sm" disabled={busy} onClick={() => onPrint?.(part)}>
                        <Printer size={14} aria-hidden /> {t('card.labelPrint')}
                      </Button>
                    </>
                  ) : null}
                  {facts.may && !back && !part.arrivedAt ? (
                    <Button size="sm" disabled={busy} onClick={() => onArrived?.(part, true)}>
                      <Check size={14} aria-hidden /> {t('card.arrived')}
                    </Button>
                  ) : null}
                  {act === 'MAKE' ? (
                    <Button size="sm" disabled={busy} onClick={() => onCustoms?.(part, 'customs-invoice')}>
                      <FileText size={14} aria-hidden /> {t('customs.make')}
                    </Button>
                  ) : null}
                  {act === 'ASK' ? (
                    <Button size="sm" disabled={busy} onClick={() => onAsk?.(part)}>
                      {t('customs.ask')}
                    </Button>
                  ) : null}
                  {act === 'ASKED' ? <Tag>{part.customs?.asked?.name ? t('customs.asked', { name: part.customs.asked.name }) : t('customs.askedNobody')}</Tag> : null}
                  {items.length > 0 ? <Menu label={<MoreHorizontal size={16} aria-hidden />} align="right" items={items} triggerProps={{ 'aria-label': t('card.more') }} /> : null}
                </li>
              )
            })}
          </ul>
        ) : null}
      </section>
    </Card>
  )
}
