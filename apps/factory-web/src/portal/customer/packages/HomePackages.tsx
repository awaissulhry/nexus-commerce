'use client'

import { useMemo, type ReactNode } from 'react'
import { Package } from 'lucide-react'
import Link from 'next/link'
import { Button } from '@nexus/ui/primitives'
import { WithMessages } from '../../../record-panels/i18n'
import { usePortalFrame } from '../../shell/frame'
import { fetchPackages, fetchPieces, type Pack, type PieceRow, type PiecesRead } from './api'
import { changedLines, hrefOf, isHidden, NS, ordersName, packageHref, packName, pieceName, readsPackages } from './model'
import { useRead } from './use-packages'
import { PiecePicture } from './view/parts'
import { usePackageWords } from './words'
import './packages.css'

interface Waits {
  readonly packages: readonly Pack[]
  readonly pieces: PiecesRead
}

/**
 * Packages on Home: each one the factory changed and that waits for this customer's yes, and the pieces that are ready with nowhere to go
 * yet; rows of the card "Waiting for you", which counts them. Nothing waits: no rows, and where packages are off nothing is read. The page reads
 * them, not the rows: the card stands elsewhere when only packages wait, and rows that read by themselves began anew there, again and again.
 */
export function useHomePackages(): { readonly reading: boolean; readonly count: number; readonly rows: ReactNode } {
  const frame = usePortalFrame()
  const { api } = frame
  const reads = readsPackages(frame)
  const { read } = useRead<Waits>(
    useMemo(
      () =>
        reads
          ? async (signal: AbortSignal) => {
              const [{ packages }, pieces] = await Promise.all([fetchPackages(api, 'mine', signal), fetchPieces(api, null, signal)])
              return { packages, pieces }
            }
          : null,
      [api, reads],
    ),
  )
  const changed = read.value?.packages.filter((pack) => pack.stage === 'CHANGED') ?? []
  const ready = read.value?.pieces.maySend ? read.value.pieces.rows.filter((row) => row.state === 'READY') : []
  const count = changed.length + (ready.length > 0 ? 1 : 0)
  return {
    reading: reads && read.state === 'loading',
    count,
    rows:
      count > 0 ? (
        <WithMessages namespaces={[NS]}>
          <Rows changed={changed} ready={ready} />
        </WithMessages>
      ) : null,
  }
}

function Rows({ changed, ready }: { readonly changed: readonly Pack[]; readonly ready: readonly PieceRow[] }) {
  const { t } = usePackageWords()
  const { prefix } = usePortalFrame()
  const orders = [...new Map(ready.map((row) => [row.piece.order.id, row.piece.order])).values()]
  return (
    <ul className="fw-ppk-home">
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
              <span>{t('home.from', { count: orders.length, orders: ordersName(t, orders) })}</span>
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
  )
}
