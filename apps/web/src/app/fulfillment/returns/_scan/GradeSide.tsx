'use client'

/** In the middle: five big rows with a number, where it goes, photos, four ticks and a note; or what was wrong in the box. */
import { useRef, type KeyboardEvent } from 'react'
import { ArrowRight } from 'lucide-react'
import { CHECKS, GRADES, ODDS, placeOf, PLACES, type CheckId, type GradeId, type OddId, type PlaceId, type StationView } from '@nexus/shared/returns'
import { Banner, Listbox, useNarrow } from '@/design-system/components'
import { Button, Checkbox, Input, Kbd, SegmentedControl, Tag } from '@/design-system/primitives'
import { pieceName, pieceTitle } from '../_lib/words'
import { Photos } from '../_parts/parts'
import { PhotoTaker } from '../_parts/PhotoTaker'
import { placeFor, placesFor, type Given, type Unit } from './stationModel'
import s from './scan.module.css'

export interface GradeSideProps {
  view: StationView; units: readonly Unit[]; at: number; given: Given; photos: readonly string[]; touch: boolean
  onGrade: (grade: GradeId) => void; onOdd: (odd: OddId | null) => void; onChange: (next: Partial<Given>) => void; onPhotos: (urls: string[]) => void; onFail: (words: string) => void; onAt: (at: number) => void; onSplit: (oneByOne: boolean) => void; onFocus: () => void
}
export function GradeSide(props: GradeSideProps) {
  const { view, units, at, given, photos, touch, onChange, onFocus } = props
  const unit = units[at]
  const piece = view.row.pieces.find((p) => p.id === unit.itemId) ?? view.row.pieces[0]
  const place = placeFor(given, view.grades)
  const effect = view.grades.find((g) => g.grade === given.grade)
  const tick = (id: CheckId) => { onChange({ checks: given.checks.includes(id) ? given.checks.filter((one) => one !== id) : [...given.checks, id] }); onFocus() }
  const taker = <PhotoTaker returnId={view.row.id} itemId={unit.itemId} count={photos.length} label={photos.length ? 'More' : 'Photo'} held={view.held} onAdded={props.onPhotos} onFail={props.onFail} />
  if (given.odd) return <InTheBox {...props} taker={taker} piece={piece} />
  const needed = effect?.photoNeeded ?? false
  return (
    <>
      <div className={s.head}>How is it?{units.length > 1 ? <span className={s.pieces}>{units.map((u, i) => <Button key={u.key} size="xs" variant="quiet" active={i === at} aria-label={`Piece ${i + 1} of ${units.length}`} onClick={() => props.onAt(i)}>{i + 1}</Button>)}<Tag tone="info">Piece {at + 1} of {units.length}</Tag></span> : <span className={s.keys}><Kbd>1</Kbd> to <Kbd>5</Kbd></span>}</div>
      <div className={s.body}>
        {view.held && <Banner tone="warning" title="This cannot be checked now">{view.held}</Banner>}
        {piece.quantity > 1 && <SegmentedControl size="sm" touch={touch} ariaLabel="All the same or one by one" value={unit.count > 1 ? 'all' : 'one'} onChange={(v) => props.onSplit(v === 'one')} options={[{ value: 'all', label: `All ${piece.quantity} are the same` }, { value: 'one', label: 'One by one' }]} />}
        <Grades view={view} value={given.grade} touch={touch} onPick={props.onGrade} />
        {/* It has its room before a grade is picked, so that no button moves when the number is pressed. */}
        {(given.grade || !touch) && (
          <div className={s.later} data-wait={given.grade ? undefined : ''}>
            <div className={s.after}>
              <div><span className={s.lbl}>It goes to</span><Listbox value={place ?? undefined} onChange={(v) => { onChange({ place: v as PlaceId }); onFocus() }} options={placesFor(given.grade ?? 'NEW').map((id) => ({ value: id, label: PLACES.find((p) => p.id === id)!.name }))} ariaLabel="It goes to" searchable={false} width="100%" /></div>
              <div>
                <span className={s.lbl}>Photo <span className={s.sub}>· {needed ? 'your proof' : 'if you want'}</span></span>
                <Photos urls={photos} label="Photo from the check" add={taker} />
              </div>
            </div>
            <div className={s.checks} role="group" aria-label="What is there">{CHECKS.map((one) => <Checkbox key={one.id} checked={given.checks.includes(one.id)} onChange={() => tick(one.id)} label={one.name} />)}</div>
            <div className={s.words}>
            {place === 'SCRAP' && <div className={s.wide}><Input size={touch ? 'md' : 'sm'} value={given.why} maxLength={300} onChange={(e) => onChange({ why: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') onFocus() }} placeholder="Why is it thrown away? Needed" aria-label="Why is it thrown away?" /></div>}
            <div className={s.wide}><Input size={touch ? 'md' : 'sm'} value={given.note} maxLength={1000} onChange={(e) => onChange({ note: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') onFocus() }} placeholder="Note, if you want" aria-label="Note" /></div>
            </div>
          </div>
        )}
      </div>
    </>
  )
}

function Grades({ view, value, touch, onPick }: { view: StationView; value: GradeId | null; touch: boolean; onPick: (grade: GradeId) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const move = (event: KeyboardEvent, i: number) => {
    const by = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0
    if (!by) return
    event.preventDefault()
    refs.current[(i + by + GRADES.length) % GRADES.length]?.focus()
  }
  return (
    <div className={s.grades} role="radiogroup" aria-label="Grade">
      {GRADES.map((grade, i) => {
        const goes = placeOf(view.grades.find((g) => g.grade === grade.id)?.place)
        return (
          <Button key={grade.id} ref={(el) => { refs.current[i] = el }} variant="quiet" className={s.grade} role="radio" aria-checked={value === grade.id} tabIndex={value === grade.id || (!value && i === 0) ? 0 : -1} heldReason={view.held} onClick={() => onPick(grade.id)} onKeyDown={(event) => move(event, i)}>
            <span className={s.key} aria-hidden>{grade.key}</span>
            <span className={s.gWords}><span className={s.gName}>{grade.name}</span><span className={s.sub}>{grade.says}</span></span>
            <span className={s.goes} data-tone={goes?.id === 'SCRAP' ? 'danger' : goes?.tone}>{!touch && <ArrowRight size={13} aria-hidden />}{goes?.short}</span>
          </Button>
        )
      })}
    </div>
  )
}

const BOX: ReadonlyArray<{ value: OddId; label: string }> = [{ value: 'NOT_OURS', label: ODDS.NOT_OURS }, { value: 'OTHER_SIZE', label: ODDS.OTHER_SIZE }, { value: 'OTHER_PRODUCT', label: ODDS.OTHER_PRODUCT }, { value: 'NOTHING', label: ODDS.NOTHING }]
/** What lies in the box when it is not right: our item beside theirs, the photos, and the words for the claim. */
function InTheBox({ given, photos, touch, onChange, onOdd, onFocus, taker, piece }: GradeSideProps & { taker: React.ReactNode; piece: StationView['row']['pieces'][number] }) {
  const narrow = useNarrow()
  const odd = given.odd!
  const wrong = BOX.some((one) => one.value === odd)
  const title = odd === 'PART_MISSING' ? 'What is missing?' : odd === 'EXTRA' ? 'What is in it too?' : 'What is in the box?'
  return (
    <>
      <div className={s.head}>{title}</div>
      <div className={s.body}>
        {wrong && odd !== 'NOTHING' && <Banner tone="info" title={given.found ? `Scanned: ${given.found.name}` : 'Scan the item in the box, or pick'}>{given.found ? 'It is one of ours. It goes on the shelf “Set aside”.' : 'A bar code of ours says at once what it is.'}</Banner>}
        {wrong && <SegmentedControl ariaLabel="What is in the box" value={odd} touch={touch} wrap={narrow} onChange={(v) => { onOdd(v as OddId); if (v === 'NOT_OURS' || v === 'NOTHING') onChange({ found: null }); onFocus() }} options={BOX.map((one) => ({ ...one }))} />}
        {wrong && (
          <div className={s.pair}>
            <div><span className={s.lbl}>We sent</span><div className={s.got}>{piece.image && /* eslint-disable-next-line @next/next/no-img-element */ <img src={piece.image} alt={piece.name} />}{piece.size && <Tag tone="neutral">{piece.size}</Tag>}</div><span className={s.sub}>{pieceTitle(piece)}</span></div>
            <div><span className={s.lbl}>In the box</span><div className={s.got} data-bad="">{(given.found?.image ?? photos[0]) ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={given.found?.image ?? photos[0]} alt={given.found?.name ?? 'What was in the box'} /> : <span className={s.sub}>{odd === 'NOTHING' ? 'nothing' : 'take a photo'}</span>}<Tag tone="danger">{ODDS[odd]}</Tag></div><span className={s.sub}>{given.found?.name ?? (given.note.trim() || (odd === 'NOTHING' ? 'an empty parcel' : 'not known yet'))}</span></div>
          </div>
        )}
        {!wrong && <Banner tone="info" title={odd === 'PART_MISSING' ? `Something of the ${pieceName(piece)} is not in the parcel` : 'Something is in the parcel that we did not send'}>It is set aside. Take photos and write what you see.</Banner>}
        <div className={s.shots}><span className={s.lbl}>{photos.length === 1 ? '1 photo' : `${photos.length} photos`} <span className={s.sub}>· the box, the label, the item, the inside</span></span><Photos urls={photos} label="Photo of what was in the box" add={taker} /></div>
        <div className={`${s.push} ${s.wide}`}><Input size={touch ? 'md' : 'sm'} value={given.note} maxLength={1000} onChange={(e) => onChange({ note: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') onFocus() }} placeholder={odd === 'PART_MISSING' ? 'What is missing?' : 'What do you see? How heavy is the box?'} aria-label="What do you see?" /></div>
      </div>
    </>
  )
}
