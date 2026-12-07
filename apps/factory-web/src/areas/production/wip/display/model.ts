import type { DisplayPreviewModel, PreviewLine } from './view/DisplayPreviewView'

/**
 * owr-a-gh11 (glitch hunt 2026-12-07, BASE's page sweep): a person without production.boards.view (Sales) who opens the line TV's
 * address saw the design's "No permission" board, but the page still read GET /production/boards/tv at once and every 10 seconds,
 * each answered 403. Now that board is drawn at once (fixtures.ts case `no-permission`) and the board is never read.
 */
export function noBoardAccess(lines: readonly PreviewLine[] | null, lineId: string | null): DisplayPreviewModel {
  return { board: { board: null, problem: 'noAccess', view: 0, staleSince: null, preview: true }, lines, lineId, paused: false }
}
