'use client'

import { ArrowLeft, ArrowRight, Check, CloudOff, FileWarning, Hourglass, List, Lock, LogOut, Package as PackageIcon, PackageCheck, PackagePlus, Pause, Plus, Repeat2, RotateCcw, Scale, Trash2, TriangleAlert, UserRound, Users } from 'lucide-react'
import type { ReactNode } from 'react'
import { FloorButton, ScanInput, type CameraScanner } from '@nexus/ui/floor'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import { floorTime } from '../../../../format'
import type { Locale } from '../../../../../lib/i18n/locales'
import type { Translate } from '../../../../../lib/i18n/messages'
import { useT } from '../../../../../lib/i18n/provider'
import { basketNameOf } from '../../../../basket/model'
import { ToneFlag, useFloorWindowLabels } from '../../../../basket/parts'
import { FloorFrameView, type FrameAction, type FrameModel } from '../../../../frame/view/FloorFrameView'
import { FloorState } from '../../../../frame/view/FloorState'
import { TaskLine } from '../../../shared/view/TaskParts'
import type { Boxes, BoxPage, BoxRow, CloseBody, Package, PackageLine } from '../api'
import { lineOfPiece, openBoxes, packageRows, type PieceRow, type Stage } from '../model'
import { BoxesPart } from './BoxesPart'
import { DonePart, type DoneAction, type DoneModel } from './DonePart'
import { OtherSheet, type OtherPick } from './OtherSheet'
import { PackCamera, type CameraSaid } from './PackCamera'
import { BOX_NS, BoxHead, PieceLine, pieceName, shortDay, WaitingLine } from './parts'
import { WeightSheet, type WeightModel } from './WeightSheet'
import { sized } from '../../../../../lib/size'
import './box.css'

/**
 * Packing on the phone: one page for one box. The camera is on; the pieces stand under it with the baskets to look for; the last scan opens
 * the weight by itself; "Close and print" ends the box and the page shows its label, who does the rest, and the next box. A tablet at the
 * packing table shows the same page in two columns, its hand scanner in place of the camera. What stops the packer is said where it stops
 * them, with the next box one tap away: somebody else packs it, it is on hold, a paper of the law is missing, a piece waits. View only.
 */
export interface BoxViewModel {
  readonly frame: FrameModel
  readonly state: 'list' | 'loading' | 'offline' | 'unavailable' | 'notFound' | 'noPermission' | 'ready'
  readonly boxes: Boxes | null
  readonly page: BoxPage | null
  readonly stage: Stage | null
  readonly rows: readonly PieceRow[]
  /** Scans kept on the phone for this box. */
  readonly kept: number
  readonly pack: Package | null
  readonly said: CameraSaid | null
  /** A wrong piece that could go in after all: the same piece of another order, or one the office is asked about. */
  readonly use: 'SAME' | 'OTHER' | null
  /** The label of another box was read while this one is packed. */
  readonly elsewhere: boolean
  /** The box the pieces go into. */
  readonly openBoxId: string | null
  /** The label just scanned names no size: a tap on a row says it. */
  readonly choose: boolean
  /** A window is open: the camera rests. */
  readonly resting: boolean
  readonly next: BoxRow | null
  readonly weight: WeightModel
  readonly other: { readonly line: PackageLine | null; readonly busy: boolean; readonly problem: string | null }
  /** The kind of piece pressed on the list: what of it goes in without a scan, and its baskets in the open box, to take one out. */
  readonly takeOut: PieceRow | null
  readonly courier: { readonly open: boolean; readonly busy: boolean; readonly problem: string | null }
  readonly done: DoneModel | null
  /** The last act that has a way back, for a moment. */
  readonly undo: { readonly words: string; readonly busy: boolean } | null
  readonly busy: boolean
  readonly now: number
  readonly locale: Locale
  readonly rtl: boolean
}

export type BoxAction =
  | { readonly type: 'code'; readonly code: string }
  | { readonly type: 'openBox'; readonly row: BoxRow }
  | { readonly type: 'list' }
  | { readonly type: 'home' }
  | { readonly type: 'retry' }
  | { readonly type: 'takeOver' }
  | { readonly type: 'use' }
  | { readonly type: 'scanNext' }
  | { readonly type: 'openElsewhere' }
  | { readonly type: 'pickBox'; readonly boxId: string }
  | { readonly type: 'weigh' }
  | { readonly type: 'weightClose' }
  | { readonly type: 'close'; readonly body: CloseBody }
  | { readonly type: 'row'; readonly row: PieceRow }
  | { readonly type: 'takeOut'; readonly code: string }
  /** In from the list, without a scan (`cellId`: a piece that has no card). */
  | { readonly type: 'putIn'; readonly code: string; readonly cellId: string | null }
  | { readonly type: 'takeOutClose' }
  | { readonly type: 'other'; readonly line: PackageLine }
  | { readonly type: 'otherPick'; readonly pick: OtherPick }
  | { readonly type: 'otherClose' }
  | { readonly type: 'courierClose' }
  | { readonly type: 'courierCode'; readonly code: string }
  | { readonly type: 'undo' }
  | DoneAction

export function BoxView({ model, camera, owed, onAction, onFrame, children }: { readonly model: BoxViewModel; readonly camera?: CameraScanner; /** The garments that have no label yet (floor/labels-owed): said while they go in; it stops nothing here, the box can not leave. */ readonly owed?: ReactNode; readonly onAction: (action: BoxAction) => void; readonly onFrame?: (action: FrameAction) => void; readonly children?: ReactNode }) {
  const t = useT(BOX_NS)
  const phone = Boolean(model.frame.phone)
  return (
    <FloorFrameView frame={model.frame} onFrame={onFrame} actions={model.state === 'ready' ? <Dock model={model} t={t} onAction={onAction} /> : undefined}>
      <div className="fw-px" data-wide={phone ? undefined : 'true'}>
        <Body model={model} t={t} camera={camera} owed={owed} phone={phone} onAction={onAction} />
      </div>
      {model.page ? <Windows model={model} t={t} camera={camera} onAction={onAction} /> : null}
      {children}
    </FloorFrameView>
  )
}

function Body({ model, t, camera, owed, phone, onAction }: { readonly model: BoxViewModel; readonly t: Translate; readonly camera?: CameraScanner; readonly owed?: ReactNode; readonly phone: boolean; readonly onAction: (action: BoxAction) => void }) {
  const retry = (
    <FloorButton size="md" variant="secondary" icon={<RotateCcw />} onClick={() => onAction({ type: 'retry' })}>
      {t('state.retry')}
    </FloorButton>
  )
  switch (model.state) {
    case 'loading':
      return <FloorState tone="info" icon={<PackageIcon />} title={t(model.boxes ? 'state.loading' : 'state.loadingList')} busy />
    case 'offline':
      return (
        <FloorState tone="warning" icon={<CloudOff />} title={t('state.offline')}>
          {retry}
        </FloorState>
      )
    case 'unavailable':
      return (
        <FloorState tone="danger" icon={<TriangleAlert />} title={t('state.unavailable')} alert>
          {retry}
        </FloorState>
      )
    case 'notFound':
      return (
        <FloorState tone="warning" icon={<PackageIcon />} title={t('state.notFound')} alert>
          <FloorButton size="md" variant="secondary" icon={<List />} onClick={() => onAction({ type: 'list' })}>
            {t('done.list')}
          </FloorButton>
        </FloorState>
      )
    case 'noPermission':
      return <FloorState tone="warning" icon={<Lock />} title={t('state.noPermission')} alert />
    case 'list':
      return <ListPage model={model} t={t} camera={camera} phone={phone} onAction={onAction} />
    case 'ready':
      return model.page ? <BoxPagePart model={model} page={model.page} t={t} camera={camera} owed={owed} phone={phone} onAction={onAction} /> : null
  }
}

/** `/floor/pack` with no box: the same list as the packer's home, for a tablet's tile, an old address or a label scanned elsewhere. */
function ListPage({ model, t, camera, phone, onAction }: { readonly model: BoxViewModel; readonly t: Translate; readonly camera?: CameraScanner; readonly phone: boolean; readonly onAction: (action: BoxAction) => void }) {
  const boxes = model.boxes
  const empty = boxes !== null && boxes.toPack.length === 0 && boxes.packed.length === 0
  return (
    <div className="fw-bk-stack fw-home">
      {empty ? (
        <FloorState tone="info" icon={<PackageCheck />} title={t('home.empty')} text={t('home.emptyHow')}>
          <FloorButton size="md" variant="secondary" onClick={() => onAction({ type: 'home' })}>
            {t('home.baskets')}
          </FloorButton>
        </FloorState>
      ) : boxes ? (
        <BoxesPart boxes={boxes} tone={null} rtl={model.rtl} now={model.now} onOpen={(row) => onAction({ type: 'openBox', row })} />
      ) : null}
      <CodeField t={t} camera={phone ? undefined : camera} disabled={false} onCode={(code) => onAction({ type: 'code', code })} />
      {model.said?.tone === 'bad' ? (
        <TaskLine tone="danger" icon={<TriangleAlert />} alert>
          {[model.said.title, model.said.body].filter(Boolean).join(' ')}
        </TaskLine>
      ) : null}
    </div>
  )
}

/** The hand scanner types here from anywhere on the page; a person types the number under the bars. A tablet opens its camera here. */
function CodeField({ t, camera, disabled, onCode }: { readonly t: Translate; readonly camera?: CameraScanner; readonly disabled: boolean; readonly onCode: (code: string) => void }) {
  const f = useT('floor')
  return (
    <ScanInput
      className={camera ? 'fw-px-gun' : 'fw-px-type'}
      label={t(camera ? 'box.gun' : 'box.type')}
      hideLabel
      placeholder={t(camera ? 'box.gun' : 'box.type')}
      scannedLabel={(code) => f('scan.read', { code: basketNameOf(code) })}
      keyboardLabel={f('scan.type')}
      keepFocus={false}
      disabled={disabled}
      camera={camera ? { scanner: camera, startLabel: f('scan.camera.start'), stopLabel: f('scan.camera.stop'), errorLabel: f('scan.camera.error') } : undefined}
      onScan={(code) => onCode(code)}
    />
  )
}

function BoxPagePart({ model, page, t, camera, owed, phone, onAction }: { readonly model: BoxViewModel; readonly page: BoxPage; readonly t: Translate; readonly camera?: CameraScanner; readonly owed?: ReactNode; readonly phone: boolean; readonly onAction: (action: BoxAction) => void }) {
  const { box } = page
  const { stage } = model
  const saved = model.rows.reduce((sum, row) => sum + row.saved, 0)
  if (stage === 'gone') return <FloorState tone="info" icon={<PackageCheck />} title={t('done.gone')} />
  if (stage === 'packed' && model.done) {
    return (
      <>
        <div className="fw-px-side">
          {model.done.fresh ? null : (
            <BoxHead
              row={box}
              t={t}
              saved={0}
              end={
                box.status === 'PACKED' ? (
                  <ToneFlag tone="cyan" icon={<PackageCheck />}>
                    {t('done.waitsDriver')}
                  </ToneFlag>
                ) : undefined
              }
            />
          )}
          {box.paper ? <PaperCard model={model} t={t} /> : null}
          <DonePart model={model.done} t={t} onAction={onAction} />
          {owed}
        </div>
        <div className="fw-px-main">
          <Pieces model={model} t={t} onAction={onAction} />
        </div>
      </>
    )
  }
  const scans = stage === 'pack' || stage === 'full' || stage === 'waiting'
  const opened = page.bench.cartons.find((carton) => carton.id === model.openBoxId) ?? null
  return (
    <>
      <div className="fw-px-side">
        <BoxHead row={box} t={t} saved={saved} />
        {box.paper && stage !== 'taken' ? <PaperCard model={model} t={t} /> : null}
        {scans ? owed : null}
        {stage === 'taken' ? <TakenCard model={model} page={page} t={t} onAction={onAction} /> : null}
        {stage === 'hold' ? <StopCard icon={<Pause />} title={t('hold.title')} body={t('hold.body')} /> : null}
        {scans ? <OpenBoxes model={model} page={page} t={t} onAction={onAction} /> : null}
        {scans && opened?.marksPrintedBefore ? (
          <TaskLine tone="warning" icon={<Trash2 />}>
            {t(opened.oldLabelMayCome ? 'box.oldLabelMayCome' : 'box.oldLabel')}
          </TaskLine>
        ) : null}
        {scans && stage !== 'full' ? (
          <>
            {phone ? <PackCamera camera={camera} resting={model.resting} hint={model.busy ? t('box.wait') : t('box.show')} said={model.said} label={t('box.show')} onCode={(code) => onAction({ type: 'code', code })} /> : <SaidLine said={model.said} />}
            {model.said?.tone === 'bad' && model.elsewhere ? (
              <div className="fw-px-two">
                <FloorButton size="md" variant="secondary" icon={model.rtl ? <ArrowLeft /> : <ArrowRight />} onClick={() => onAction({ type: 'openElsewhere' })}>
                  {t('wrong.openLabel')}
                </FloorButton>
                <FloorButton size="md" variant="secondary" onClick={() => onAction({ type: 'scanNext' })}>
                  {t('wrong.next')}
                </FloorButton>
              </div>
            ) : model.said?.tone === 'bad' && model.use ? (
              <div className="fw-px-two">
                <FloorButton size="md" variant="secondary" icon={<Repeat2 />} heldReason={model.busy ? t('box.wait') : null} onClick={() => onAction({ type: 'use' })}>
                  {t(model.use === 'SAME' ? 'wrong.useSame' : 'wrong.useOther')}
                </FloorButton>
                <FloorButton size="md" variant="secondary" onClick={() => onAction({ type: 'scanNext' })}>
                  {t('wrong.next')}
                </FloorButton>
              </div>
            ) : null}
            <CodeField t={t} camera={phone ? undefined : camera} disabled={model.resting} onCode={(code) => onAction({ type: 'code', code })} />
          </>
        ) : null}
        {stage === 'full' && box.paper ? (
          <button type="button" className="fw-px-line" onClick={() => onAction({ type: 'weigh' })}>
            <Scale aria-hidden="true" />
            <span>
              <strong>{t('box.weigh')}</strong>
              <span className="fw-px-sub">{t('paper.stay')}</span>
            </span>
          </button>
        ) : null}
        {stage === 'waiting' ? (
          <TaskLine tone="info" icon={<Hourglass />}>
            {t('box.waitsOpen')}
          </TaskLine>
        ) : null}
      </div>
      <div className="fw-px-main">
        <Pieces model={model} t={t} onAction={onAction} />
      </div>
    </>
  )
}

/** Two boxes are open (one was opened again): which one the pieces go into, the one on the screen. */
function OpenBoxes({ model, page, t, onAction }: { readonly model: BoxViewModel; readonly page: BoxPage; readonly t: Translate; readonly onAction: (action: BoxAction) => void }) {
  const open = openBoxes(page.bench)
  if (open.length === 0) return null
  return (
    <div className="fw-px-open" role="radiogroup" aria-label={t('box.into')}>
      <strong>{t('box.into')}</strong>
      {open.map((carton) => (
        <FloorButton key={carton.id} size="md" variant={carton.id === model.openBoxId ? 'primary' : 'secondary'} role="radio" aria-checked={carton.id === model.openBoxId} icon={carton.id === model.openBoxId ? <Check /> : <PackageIcon />} onClick={() => onAction({ type: 'pickBox', boxId: carton.id })}>
          {t('box.nextNo', { n: carton.seq })}
        </FloorButton>
      ))}
    </div>
  )
}

/** A tablet's hand scanner has no picture to write on: the answer stands on a line of its own, as big. */
function SaidLine({ said }: { readonly said: CameraSaid | null }) {
  return (
    <p role="status" aria-live="assertive" className="fw-px-said-line" data-tone={said?.tone ?? 'none'}>
      {said ? (
        <span key={said.at}>
          <strong>{said.title}</strong> {said.body}
        </span>
      ) : null}
    </p>
  )
}

function Pieces({ model, t, onAction }: { readonly model: BoxViewModel; readonly t: Translate; readonly onAction: (action: BoxAction) => void }) {
  const pack = packageRows(model.pack)
  const asked = model.pack?.asked ?? null
  return (
    <>
      <ul className="fw-px-pieces" aria-label={t('box.pieces')}>
        {model.rows.map((row) => (
          <PieceLine key={row.cellId} row={row} t={t} now={model.now} choose={model.choose} onOpen={() => onAction({ type: 'row', row })} />
        ))}
        {pack.flatMap((entry) =>
          entry.kind === 'waits' ? [<WaitingLine key={entry.line.id} name={pieceName(t, entry.line.piece.name)} size={entry.line.piece.size} where={entry.line.where ? (model.locale === 'it' ? entry.line.where.it : entry.line.where.en) : null} until={entry.line.readyOn ? shortDay(entry.line.readyOn) : null} t={t} />] : [],
        )}
      </ul>
      {asked ? (
        <div className="fw-px-line" data-tone="ask">
          <Users aria-hidden="true" />
          <span>
            <strong>{t(`other.${asked}`)}</strong>
            <span className="fw-px-sub">{t('other.hear')}</span>
          </span>
        </div>
      ) : model.stage === 'pack' ? (
        pack.flatMap((entry) =>
          entry.kind === 'other'
            ? [
                <FloorButton key={entry.line.id} size="md" variant="secondary" block icon={<Repeat2 />} onClick={() => onAction({ type: 'other', line: entry.line })}>
                  {pack.filter((row) => row.kind === 'other').length > 1 ? `${t('other.button')} ${pieceName(t, entry.line.piece.name)}${entry.line.piece.size ? ` ${sized(entry.line.piece.size)}` : ''}` : t('other.button')}
                </FloorButton>,
              ]
            : [],
        )
      ) : null}
    </>
  )
}

function StopCard({ icon, title, body, children }: { readonly icon: ReactNode; readonly title: string; readonly body: string; readonly children?: ReactNode }) {
  return (
    <section className="fw-px-stop" aria-label={title}>
      <span className="fw-px-stop-icon" aria-hidden="true">
        {icon}
      </span>
      <div>
        <strong>{title}</strong>
        <p>{body}</p>
        {children}
      </div>
    </section>
  )
}

function PaperCard({ model, t }: { readonly model: BoxViewModel; readonly t: Translate }) {
  const paper = model.page!.box.paper!
  return <StopCard icon={<FileWarning />} title={paper.asked ? t('paper.titleAsked', { name: paper.asked }) : paper.who ? t('paper.title', { name: paper.who.name }) : t('paper.titleOffice')} body={t('paper.body', { papers: paper.missing.map((code) => t(`paper.${code}`)).join(', ') })} />
}

function TakenCard({ model, page, t, onAction }: { readonly model: BoxViewModel; readonly page: BoxPage; readonly t: Translate; readonly onAction: (action: BoxAction) => void }) {
  const packer = page.box.packer!
  return (
    <section className="fw-px-stop" data-tone="plain" aria-label={packer.name ? t('taken.title', { name: packer.name }) : t('taken.hidden')}>
      <span className="fw-px-stop-icon" aria-hidden="true">
        <UserRound />
      </span>
      <div>
        <strong>{packer.name ? t('taken.title', { name: packer.name }) : t('taken.hidden')}</strong>
        <p>{t('taken.body', { time: floorTime(packer.since, { locale: model.locale }) })}</p>
        <FloorButton size="md" variant="secondary" icon={<UserRound />} heldReason={model.busy ? t('box.wait') : null} onClick={() => onAction({ type: 'takeOver' })}>
          {t('taken.take')}
        </FloorButton>
      </div>
    </section>
  )
}

/** The foot: one big button that is always the next step, and the 2nd box beside it while pieces are left. */
function Dock({ model, t, onAction }: { readonly model: BoxViewModel; readonly t: Translate; readonly onAction: (action: BoxAction) => void }) {
  const { page, stage } = model
  if (!page || !stage) return null
  const left = model.rows.reduce((sum, row) => sum + Math.max(0, row.quantity - row.packed - row.saved), 0)
  const open = page.bench.cartons.find((carton) => carton.id === model.openBoxId)
  const arrow = model.rtl ? <ArrowLeft /> : <ArrowRight />
  // One blue button: while the office does not know that this one is packed, that press comes first.
  const last = stage === 'packed' && page.box.status === 'DRAFT' && page.box.waits === null && !model.done?.settling
  const next = model.next ? (
    <FloorButton size="lg" variant={last ? 'secondary' : 'primary'} block className="fw-px-go" icon={arrow} onClick={() => onAction({ type: 'openBox', row: model.next! })}>
      {t('done.next', { customer: model.next.customer })}
    </FloorButton>
  ) : (
    <FloorButton size="lg" variant={last ? 'secondary' : 'primary'} block className="fw-px-go" icon={<List />} onClick={() => onAction({ type: 'home' })}>
      {t('done.list')}
    </FloorButton>
  )
  const several = openBoxes(page.bench).length > 1
  const second = open && open.garments > 0 && left > 0 ? (
    <FloorButton size="lg" variant="secondary" className="fw-px-second" icon={several ? <PackageIcon /> : <Plus />} onClick={() => onAction({ type: 'weigh' })}>
      {/* Another box stands open already: closing this one begins no new one. */}
      {several ? t('box.closeNo', { n: open.seq }) : t('box.nextNo', { n: page.bench.cartons.length + 1 })}
    </FloorButton>
  ) : null
  const asked = (model.pack?.asked ?? null) !== null
  return (
    <div className="fw-px-foot">
      {model.undo ? (
        <div className="fw-px-undo" role="status">
          <span>{model.undo.words}</span>
          <FloorButton size="md" variant="secondary" icon={<RotateCcw />} heldReason={model.undo.busy ? t('box.wait') : null} onClick={() => onAction({ type: 'undo' })}>
            {t('done.undo')}
          </FloorButton>
        </div>
      ) : null}
      <div className="fw-px-dock">
        {stage === 'pack' && !asked ? (
          <>
            {second}
            <span className="fw-px-left" role="status">
              <PackageIcon aria-hidden="true" />
              {t('box.left', { count: left })}
            </span>
          </>
        ) : stage === 'full' && !page.box.paper ? (
          <FloorButton size="lg" variant="success" block icon={<Scale />} onClick={() => onAction({ type: 'weigh' })}>
            {t('box.weigh')}
          </FloorButton>
        ) : (
          <>
            {stage === 'pack' ? second : null}
            {next}
          </>
        )}
      </div>
    </div>
  )
}

function Windows({ model, t, camera, onAction }: { readonly model: BoxViewModel; readonly t: Translate; readonly camera?: CameraScanner; readonly onAction: (action: BoxAction) => void }) {
  const labels = useFloorWindowLabels()
  const f = useT('floor')
  const openBox = model.page!.bench.cartons.find((carton) => carton.id === model.openBoxId)
  const piece = model.takeOut
  const inside = piece?.inside.filter((basket) => basket.box === openBox?.seq) ?? []
  const otherLine = piece && !piece.done && !model.pack?.asked ? lineOfPiece(model.pack, piece) : null
  return (
    <>
      <WeightSheet key={openBox?.id ?? 'none'} model={model.weight} t={t} comma={model.locale === 'it'} onClose={() => onAction({ type: 'weightClose' })} onConfirm={(body) => onAction({ type: 'close', body })} />
      <OtherSheet line={model.other.line} busy={model.other.busy} problem={model.other.problem} t={t} onPick={(pick) => onAction({ type: 'otherPick', pick })} onClose={() => onAction({ type: 'otherClose' })} />
      <Modal
        open={model.takeOut !== null}
        onClose={() => onAction({ type: 'takeOutClose' })}
        title={piece ? (piece.packed > 0 && piece.put.length === 0 ? t('out.title', { name: pieceName(t, piece.name) }) : piece.size ? t('put.title', { name: pieceName(t, piece.name), size: piece.size }) : pieceName(t, piece.name)) : ''}
        size="md"
        sheet
        className="fw-floor-dialog fw-px-dialog"
        labels={labels}
      >
        {piece ? (
          <div className="fw-px-other">
            {/* No scan says which piece it is, so the packer looks at the size first. */}
            {piece.put.length > 0 ? <p className="fw-px-sub">{t(piece.size ? 'put.look' : 'put.lookPlain')}</p> : null}
            {piece.put.map((entry) => (
              <FloorButton key={entry.code} size="lg" variant="primary" block icon={<PackagePlus />} heldReason={model.busy ? t('box.wait') : null} onClick={() => onAction({ type: 'putIn', code: entry.code, cellId: entry.cellId })}>
                {entry.cellId ? t('put.noCard') : t('put.basket', { count: entry.quantity, code: basketNameOf(entry.code) })}
              </FloorButton>
            ))}
            {piece.ownLabel && !piece.done ? <p className="fw-px-sub">{t('put.ownLabel')}</p> : null}
            {otherLine ? (
              <FloorButton size="md" variant="secondary" block icon={<Repeat2 />} heldReason={model.busy ? t('box.wait') : null} onClick={() => onAction({ type: 'other', line: otherLine })}>
                {t('other.button')}
              </FloorButton>
            ) : null}
            {inside.map((basket) => (
              <FloorButton key={basket.code} size="lg" variant="secondary" block icon={<LogOut />} heldReason={model.busy ? t('box.wait') : null} onClick={() => onAction({ type: 'takeOut', code: basket.code })}>
                {t('out.do', { code: basketNameOf(basket.code) })}
              </FloorButton>
            ))}
            {inside.length === 0 && piece.packed > 0 ? <p className="fw-px-sub">{t('out.none')}</p> : null}
            {piece.packed === 0 && piece.put.length === 0 && !piece.ownLabel ? <p className="fw-px-sub">{t('put.nothing')}</p> : null}
          </div>
        ) : null}
      </Modal>
      <Modal open={model.courier.open} onClose={() => onAction({ type: 'courierClose' })} title={t('courier.title')} size="md" sheet className="fw-floor-dialog fw-px-dialog" labels={labels}>
        {model.courier.open ? (
          <div className="fw-px-other">
            <PackCamera camera={camera} resting={model.courier.busy} hint={model.courier.busy ? t('box.wait') : t('courier.hint')} said={null} label={t('courier.title')} onCode={(code) => onAction({ type: 'courierCode', code })} />
            {model.courier.problem ? (
              <TaskLine tone="danger" icon={<TriangleAlert />} alert>
                {model.courier.problem}
              </TaskLine>
            ) : null}
            <ScanInput className="fw-px-type" label={t('courier.type')} hideLabel placeholder={t('courier.type')} scannedLabel={(code) => f('scan.read', { code })} keyboardLabel={f('scan.type')} disabled={model.courier.busy} minLength={5} onScan={(code) => onAction({ type: 'courierCode', code })} />
          </div>
        ) : null}
      </Modal>
    </>
  )
}
