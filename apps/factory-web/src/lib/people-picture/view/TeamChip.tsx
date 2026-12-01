'use client'

import type { ReactElement, ReactNode } from 'react'
import type { PictureSource } from '../model'
import { PeoplePicture } from './PeoplePicture'

/**
 * owb-b5 (w5.4) — a team as one chip: its picture and its name, in every place that names a team (the order's Team part, the board,
 * the leader's card, Give to…). Not a button: a host that makes it a door wraps it. Draws what the host read; fetches nothing.
 * Owner after the base: S3.
 * owr-s3-23 (look S2 round 7, S2R7-3; prototype teams.js:48 `tChip(t, extra)`): the design's pill takes small words INSIDE it, after
 * the name (the order's Team part: the leader · "in charge" · the baskets) — `sub`. Absent: the picture and the name, as before.
 */
export interface TeamChipProps {
  /** The team as read: its name and its picture columns (Team.pictureKind, pictureIcon, pictureColour); always drawn as a team. */
  readonly team: PictureSource & { readonly name: string }
  /** Small words inside the pill, after the name; absent or empty: none. */
  readonly sub?: ReactNode
}

export function TeamChip({ team, sub }: TeamChipProps): ReactElement {
  return (
    <span className="fw-ppic-chip">
      <PeoplePicture source={{ ...team, who: 'team' }} size="sm" nameBeside />
      <span className="fw-ppic-name" title={team.name}>
        {team.name}
      </span>
      {sub ? <small className="fw-ppic-sub">{sub}</small> : null}
    </span>
  )
}
