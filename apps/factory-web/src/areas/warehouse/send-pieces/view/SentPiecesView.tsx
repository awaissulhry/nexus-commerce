'use client'

import type { ReactElement } from 'react'
import { MoreHorizontal, PackageOpen, Printer, RotateCcw, Truck, Warehouse } from 'lucide-react'
import { Card, Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button, Tag } from '@nexus/ui/primitives'
import { formatDateTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import type { Pieces, SentPart } from '../api'
import { goodsLine, PIECES_NS } from '../model'
import '../send-pieces.css'

/** What of a shipment lies in our warehouse, and what left it piece by piece: each with its paper and its way back. Draws its model. */
export function SentPiecesView({ facts, onSend, onPrint, onBack }: { readonly facts: Pieces; readonly onSend?: () => void; readonly onPrint?: (part: SentPart) => void; readonly onBack?: (part: SentPart) => void }): ReactElement | null {
  const t = useT(PIECES_NS)
  const locale = useLocale()
  if (!facts.warehouse || (facts.parts.length === 0 && facts.held !== null)) return null
  const count = (pieces: number) => t('pieces', { count: pieces })
  return (
    <Card padded>
      <section className="fw-spc-card" aria-labelledby="pieces-here">
        <div className="fw-spc-head">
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
              const items: MenuItemDef[] = [
                ...(part.note?.live && !back ? [{ id: 'print', label: t('card.print'), icon: <Printer size={14} aria-hidden />, onSelect: () => onPrint?.(part) }] : []),
                ...(facts.may && !back ? [{ id: 'back', label: t('card.back'), icon: <RotateCcw size={14} aria-hidden />, disabled: part.back !== null, description: part.back ? t(`why.${part.back.code}`) : undefined, onSelect: () => onBack?.(part) }] : []),
              ]
              return (
                <li key={part.id} className={back ? 'is-back' : undefined}>
                  <Truck size={16} aria-hidden />
                  <span className="fw-spc-words">
                    <strong>{goodsLine(part.goods, count)}</strong>
                    <small>
                      {[
                        [part.to.name, part.to.city].filter(Boolean).join(', '),
                        part.transportBy === 'CARRIER' ? [part.carrierName, part.trackingNumber].filter(Boolean).join(' ') : t(`who.${part.transportBy}`),
                        part.note ? t(part.note.live ? 'card.note' : 'card.noteGone', { number: part.note.number }) : null,
                        formatDateTime(part.takenBackAt ?? part.sentAt, { locale }),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  </span>
                  {back ? <Tag>{t('card.isBack')}</Tag> : null}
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
