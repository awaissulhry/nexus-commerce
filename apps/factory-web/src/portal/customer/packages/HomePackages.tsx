'use client'

import { useCallback } from 'react'
import { Package } from 'lucide-react'
import Link from 'next/link'
import { Button } from '@nexus/ui/primitives'
import { Card } from '@nexus/ui/components'
import { WithMessages } from '../../../record-panels/i18n'
import { usePortalFrame } from '../../shell/frame'
import { fetchPackages, fetchPieces, type Pack, type PiecesRead } from './api'
import { changedLines, hrefOf, isHidden, NS, ordersName, packageHref, packName, pieceName, readsPackages } from './model'
import { useRead } from './use-packages'
import { PiecePicture } from './view/parts'
import { usePackageWords } from './words'
import './packages.css'

/**
 * Packages on Home: each one the factory changed and that waits for this customer's yes, and the pieces that are ready with nowhere to go
 * yet. Nothing waits: nothing is drawn, and where packages are off nothing is read.
 */
export function HomePackages() {
  const frame = usePortalFrame()
  if (!readsPackages(frame)) return null
  return (
    <WithMessages namespaces={[NS]}>
      <Rows />
    </WithMessages>
  )
}

function Rows() {
  const words = usePackageWords()
  const { t } = words
  const { api, prefix } = usePortalFrame()
  const { read } = useRead<{ readonly packages: readonly Pack[]; readonly pieces: PiecesRead }>(
    useCallback(async (signal: AbortSignal) => ({ packages: (await fetchPackages(api, 'mine', signal)).packages, pieces: await fetchPieces(api, null, signal) }), [api]),
  )
  if (!read.value) return null
  const changed = read.value.packages.filter((pack) => pack.stage === 'CHANGED')
  const ready = read.value.pieces.maySend ? read.value.pieces.rows.filter((row) => row.state === 'READY') : []
  if (changed.length === 0 && ready.length === 0) return null
  const orders = [...new Map(ready.map((row) => [row.piece.order.id, row.piece.order])).values()]
  return (
    <Card padded className="fw-ppk-home" header={t('home.title')}>
      <ul>
        {changed.map((pack) => {
          const line = changedLines(pack)[0]
          const to = pack.to && !isHidden(pack.to) ? t('home.to', { place: pack.to.name }) : null
          const swap = line?.instead ? `${line.quantity} × ${pieceName(t, line.piece)} → ${line.instead.quantity} × ${pieceName(t, line.instead.piece)}` : null
          return (
            <li key={pack.id}>
              {line ? <PiecePicture piece={line.piece} /> : null}
              <span className="fw-ppk-what">
                <strong>
                  <Link href={packageHref(prefix, pack.id)}>{t('home.changed', { name: packName(t, pack.seq), count: pack.change?.things ?? 1 })}</Link>
                </strong>
                <span>{[swap, to].filter(Boolean).join(' · ')}</span>
              </span>
              <Button asChild size="sm" variant="primary">
                <Link href={packageHref(prefix, pack.id)}>{t('home.look')}</Link>
              </Button>
            </li>
          )
        })}
        {ready.length > 0 ? (
          <li>
            <PiecePicture piece={ready[0]!.piece} />
            <span className="fw-ppk-what">
              <strong>
                <Link href={hrefOf(prefix)}>{t('home.ready', { count: ready.reduce((sum, row) => sum + row.quantity, 0) })}</Link>
              </strong>
              <span>{t('home.from', { orders: ordersName(t, orders) })}</span>
            </span>
            <Button asChild size="sm">
              <Link href={hrefOf(prefix)}>
                <Package size={14} aria-hidden />
                {t('home.send')}
              </Link>
            </Button>
          </li>
        ) : null}
      </ul>
    </Card>
  )
}
