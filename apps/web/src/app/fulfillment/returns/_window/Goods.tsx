'use client'

/** Check and photos: what each piece is like, where it went, its photos. The grade itself is given in Scan in, one place for all. */
import { PackageCheck, Trash2 } from 'lucide-react'
import { gradeName, ODDS, placeOf, type ReturnPiece, type ReturnWindow } from '@nexus/shared/returns'
import { Card, EmptyState, useNarrow } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import { savePhotos } from '../_asks/savePhotos'
import type { ReturnActs } from '../_asks/useReturnActs'
import { usePress, WAIT } from '../_asks/ask'
import { dropPhoto } from '../_lib/api'
import { useTold } from '../_lib/useTold'
import { pieceTitle, quoted } from '../_lib/words'
import { NameLine, Photos, pieceSub, SizeTile } from '../_parts/parts'
import { PhotoTaker } from '../_parts/PhotoTaker'
import { changedReturn } from './useReturn'
import s from './returnWindow.module.css'

export function Goods({ data, acts }: { data: ReturnWindow; acts: ReturnActs }) {
  const narrow = useNarrow()
  const { row } = data
  if (!row.pieces.length) return <EmptyState title="No piece in this return" description="Scan the parcel to say what is in it." />
  const again = <Button size="sm" touch={narrow} variant={row.step === 'check' ? 'primary' : 'secondary'} heldReason={data.acts.check.held} onClick={() => acts.station(row)}><PackageCheck size={13} aria-hidden />{data.acts.check.label}</Button>
  return <div className={s.col}>{row.pieces.map((piece, i) => <Piece key={piece.id} returnId={row.id} number={row.number} piece={piece} action={i === 0 ? again : null} held={row.ships === 'AMAZON' ? 'Amazon has these goods.' : null} />)}</div>
}

function Piece({ returnId, number, piece, action, held }: { returnId: string; number: string; piece: ReturnPiece; action: React.ReactNode; held: string | null }) {
  const told = useTold()
  const narrow = useNarrow()
  const { busy, run } = usePress()
  const place = placeOf(piece.place)
  const remove = (url: string) => run(async () => { const answer = await dropPhoto(returnId, piece.id, url); if (answer.error) told.fail(answer.error); else { changedReturn(returnId); told.done('The photo is gone.') } })
  return (
    <Card header={<span className={s.pieceHead}><SizeTile size={piece.size} /><span className={s.grow}><NameLine name={pieceTitle(piece)} full={piece.name} /><span className={s.sub}>{pieceSub(piece)}</span></span></span>} headingLevel={3} headerAction={action}>
      <dl className={s.sum}>
        <dt>How is it</dt><dd>{piece.odd ? <Tag tone="danger">{ODDS[piece.odd]}</Tag> : piece.grade ? gradeName(piece.grade) : 'Not checked yet'}</dd>
        <dt>Where is it</dt><dd>{place ? <Tag tone={place.tone === 'neutral' ? 'neutral' : place.tone}>{place.done}</Tag> : piece.grade ? 'In stock' : '–'}</dd>
      </dl>
      {piece.note && <p className={`${s.quote} ${s.foot}`}>{quoted(piece.note)}</p>}
      <h4 className={s.h4}>Photos <span className={s.sub}>10 at most for one piece</span></h4>
      <div className={s.photoGrid}>
        {piece.photos.map((url, i) => <span key={url} className={s.onePhoto}><Photos urls={[url]} label="Photo from the check" big /><Button size="xs" variant="quiet" touch={narrow} aria-label={`Take photo ${i + 1} away`} heldReason={busy ? WAIT : held} onClick={() => void remove(url)}><Trash2 size={12} aria-hidden /> Remove</Button></span>)}
        <PhotoTaker returnId={returnId} itemId={piece.id} count={piece.photos.length} label="Add" held={held} onAdded={() => changedReturn(returnId)} onFail={told.fail} />
      </div>
      {piece.photos.length > 0 && <div className={s.btns}><Button size="sm" touch={narrow} onClick={() => void savePhotos(piece.photos, number).then((wrong) => { if (wrong) told.fail(wrong) })}>{piece.photos.length === 1 ? 'Save the photo' : `Save the ${piece.photos.length} photos`}</Button></div>}
    </Card>
  )
}
