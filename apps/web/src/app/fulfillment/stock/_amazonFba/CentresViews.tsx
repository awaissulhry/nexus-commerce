'use client'

/**
 * Stock › Amazon FBA › Per centre, Aged, Unfulfillable: from the nightly read of what Amazon itself writes about our pieces.
 * Read only. Its switch off, or nothing read: one sentence, no number.
 */
import type { ReactNode } from 'react'
import { Card } from '@/design-system/components'
import { IdentityCell, SkuTag } from '@/design-system/grid'
import Link from '@/lib/workspaces/Link'
import { outboundHref } from '../../outbound/_lib/outboundRoutes'
import { agedWords, centreWords, centresNote, type CentresAnswer, type CentresPart } from './fbaMore'
import { marketCode, n, plural } from './fbaModel'
import s from './amazonFba.module.css'

const HEAD: Record<CentresPart, string> = { centres: 'Per fulfilment centre', aged: 'More than 180 days at Amazon', unfulfillable: 'Amazon cannot sell these' }

function PieceRow({ piece, hrefOf, long, children }: { /** The numbers are a sentence: on a phone they stand under the name. */ long?: boolean; piece: { sku: string; productId: string | null; name: string | null; variant: string | null; imageUrl: string | null }; hrefOf: (sku: string) => string; children: ReactNode }) {
  return (
    <li className={`${s.panRow} ${long ? s.panLong : ''}`}>
      <IdentityCell
        image={piece.imageUrl}
        title={piece.productId ? <Link href={hrefOf(piece.sku)} className="nds-cell-title-link" scroll={false}>{piece.name ?? piece.sku}</Link> : 'Not a product in Nexus'}
        sub={<><SkuTag>{piece.sku}</SkuTag>{piece.variant && <span className={s.variant}>· {piece.variant}</span>}</>}
      />
      {children}
    </li>
  )
}

/** One of the three lists. `answer` null: it is read now (the sentence keeps its line). */
export function CentresSection({ part, answer, hrefOf, error }: { part: CentresPart; answer: CentresAnswer | null; hrefOf: (sku: string) => string; error?: ReactNode }) {
  return (
    <section className={s.section} aria-labelledby={`fba-${part}`}>
      <h2 id={`fba-${part}`} className={s.sectionHead}>{HEAD[part]}</h2>
      {error ?? <p className={s.muted} role="status">{answer ? centresNote(answer, part) : 'Reading…'}</p>}
      {answer && part === 'centres' && answer.day && (answer.centres.length ? (
        <div className={s.centres}>
          {answer.centres.map((c) => (
            <Card key={c.centre} padded className={s.centre}><b>{c.centre}</b><span className={s.muted}>{plural(c.skus, 'SKU')}</span><span className={s.centreWords}>{centreWords(c)}</span></Card>
          ))}
        </div>
      ) : <p className={s.muted}>No piece of ours lies in a centre.</p>)}
      {answer && part === 'aged' && answer.agedAt && (answer.aged.length ? (
        <ul className={s.panList}>{answer.aged.map((a) => <PieceRow key={`${a.sku}|${a.marketplaceId}`} piece={a} hrefOf={hrefOf} long><span className={s.muted}>Amazon {marketCode(a.marketplaceId)}</span><span className={s.panQty}>{agedWords(a)}</span></PieceRow>)}</ul>
      ) : <p className={s.muted}>No piece lies there for more than 180 days.</p>)}
      {answer && part === 'unfulfillable' && answer.day && (answer.cannotSell.length ? (
        <ul className={s.panList}>{answer.cannotSell.map((c) => <PieceRow key={`${c.sku}|${c.centre}|${c.condition}`} piece={c} hrefOf={hrefOf}><span className={s.muted}>{c.condition} · {c.centre}</span><b className={s.panQty}>{n(c.pieces)}</b></PieceRow>)}</ul>
      ) : <p className={s.muted}>Amazon can sell every piece.</p>)}
      {part === 'unfulfillable' && <p className={s.muted}>What was asked back from Amazon stands in <Link href={outboundHref('removals')} className={s.textLink}>Outbound › Removals</Link></p>}
    </section>
  )
}
