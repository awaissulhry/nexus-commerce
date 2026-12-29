'use client'

import { Check, ChevronLeft, ChevronRight, Hand, Hourglass, Image as ImageIcon, RotateCcw, Users } from 'lucide-react'
import { departmentToneClass } from '../../../../lib/department/model'
import { useFloorWords } from '../../../../lib/floor-words/FloorWords'
import type { BasketRow } from '../../api'
import { basketNameOf, deptOf } from '../../model'
import { BASKET_NS, BasketPic, RowFlags, StateFlag, ToneFlag } from '../../parts'
import { BasketSub, RowSize, subLineOf, usePiecesWord, WorkerMark } from '../../row-words'
import { HoldFlag, RepairFlag, RestrictedFlag } from '../../hold-flags'
import { HELP2_NAMESPACE } from '../../help/words'
import { isSizeCode, SizeChip } from '../../check/SizeChip'
import { sized } from '../../../../lib/size'
import './home.css'

/**
 * owb-fl-lm1 (look match; P/floor.js fbRow, css v2 `.fb`) — ONE basket of "In this department" on the phone: a card in its department's
 * colour (the thick left edge), the picture first, the basket's number big, the customer's code, the chips (Do this first, the state,
 * a problem, a new design, late) and the round "›" — the whole card is ONE tap that opens the basket. View only.
 * owb-fl-lm8 (G6): under the number the prototype's sub-line "SEED-C1 · Race suit No. 19" (the code, what the basket is, its pieces);
 * "New design" also from the row's own flag; the person who holds it now (letters + first name, or "Mine") at the end of the chips.
 * owb-fl-lm10 (look row 1): "New design" in the yellow group tone (P `.fstate.t-yellow`); the picture 80 px (home.css).
 * owr-s5-6 (F5): "On hold" in the place of the state; "Restricted" after Late.
 * owr-s5-17 (look row W-82 (4)): the number is the basket's NAME ("B-0001J1", model basketNameOf), never its card code.
 * owr-s5-40 step 2 (P/floor.js fbRow `FW(…)`): on an Urdu floor every chip's word is the Urdu word above its small English word.
 * The size of its garments stands big at the end of the row, in the place of the round "›" (made to measure: said under the name instead). For who checks: "2nd person" on a checked
 * basket that a second person must release, "Release waits" on one whose release waits for something else (a paper).
 * Fix round 21 Dec (FR-5, R3 #12): `savedHere` — this person's own act on the basket still kept on the phone: "Saved here" after the state.
 */
export function BasketCard({ row, locale, now, newDesign, savedHere = false, rtl, onOpen }: { readonly row: BasketRow; readonly locale: string; readonly now: number; readonly newDesign: boolean; readonly savedHere?: boolean; readonly rtl?: boolean; readonly onOpen: () => void }) {
  const fw = useFloorWords(BASKET_NS)
  const fwh = useFloorWords(HELP2_NAMESPACE)
  const dept = deptOf(row.step.department, locale)
  const sub = subLineOf({ code: row.customerCode, label: row.label ?? null, pieces: row.pieces ?? null }, usePiecesWord())
  // Only a size of a few signs goes into the chip; words ("Made to measure", "One size fits all") lie over nothing on a line of their own
  const inChip = !row.toMeasure && isSizeCode(row.size)
  return (
    <button type="button" className={`fw-bkc ${dept ? departmentToneClass(dept.tone) : ''}`} data-problem={row.flags.problem ? 'true' : undefined} onClick={onOpen}>
      <span className="fw-bkc-pic">
        <BasketPic id={row.bundleId} code={row.code} picture={row.picture} size="board" now={now} />
      </span>
      <span className="fw-bkc-text">
        {/* owr-s5-17 (look row W-82 (4)): the basket's name "B-0001J1" (the paper's), never the card code */}
        <bdi className="fw-bkc-id">{basketNameOf(row.code)}</bdi>
        {sub ? <BasketSub sub={sub} className="fw-bkc-sub" /> : null}
        {row.toMeasure ? <RowSize size={null} toMeasure /> : row.size && !inChip ? <bdi className="fw-bkc-size">{sized(row.size)}</bdi> : null}
        <span className="fw-bkc-chips">
          {row.flags.first ? <RowFlags first /> : null}
          {/* Quality sent it back: said on the list, before anybody opens it */}
          {row.sentBack ? (
            <ToneFlag tone="red" icon={<RotateCcw />}>
              {fw('flag.sentBack')}
            </ToneFlag>
          ) : null}
          {/* S5 N25 (owner round 2026-12-17): given to the reader today (violet, the hand: as the leader's "Given"). */}
          {row.givenToYou ? (
            <ToneFlag tone="violet" icon={<Hand />}>
              {fw('flag.givenToYou')}
            </ToneFlag>
          ) : null}
          {/* owr-s5-6 (F5; P/floor.js fState → fHold): an order on hold — ONE chip in the place of the state. */}
          {row.onHold ? (
            <HoldFlag />
          ) : row.check?.state === 'SECOND_PERSON' ? (
            <ToneFlag tone="violet" icon={<Users />}>
              {fw('check.chipSecond')}
            </ToneFlag>
          ) : row.check?.state === 'RELEASE' ? (
            <ToneFlag tone="yellow" icon={<Hourglass />}>
              {fw('check.chipRelease')}
            </ToneFlag>
          ) : (
            <StateFlag state={row.state} />
          )}
          {/* Fix round 21 Dec (FR-5, R3 #12): this person's Start, Pause or Done still kept on the phone — My record's one tick and words. */}
          {savedHere ? (
            <ToneFlag tone="slate" icon={<Check />}>
              {fwh('me.rec.onPhone')}
            </ToneFlag>
          ) : null}
          {row.flags.problem ? <RowFlags problem /> : null}
          {newDesign || row.flags.newDesign ? (
            <ToneFlag tone="yellow" icon={<ImageIcon />}>
              {fw('flag.newDesign')}
            </ToneFlag>
          ) : null}
          {row.flags.late ? <RowFlags late /> : null}
          {/* owr-s5-6 (F5; P/floor.js fbRow `restrictedW`): after Late, before the person. */}
          {row.repair ? <RepairFlag /> : null}
          {row.restricted ? <RestrictedFlag /> : null}
          {row.worker ? <WorkerMark name={row.worker.name} mine={row.worker.mine} /> : null}
        </span>
      </span>
      {inChip ? (
        <SizeChip size={row.size ?? ''} stacked />
      ) : (
        <span className="fw-bkc-go" aria-hidden="true">
          {rtl ? <ChevronLeft /> : <ChevronRight />}
        </span>
      )}
    </button>
  )
}
