/**
 * Excel ends every copy with a line end. The grid reads that as one more row of one empty cell and writes it, so the cell
 * under the pasted block was emptied and saved without a word. Every table that takes a paste sets the grid's own switch,
 * `suppressLastEmptyLineOnPaste`; `everyPasteTable.vitest.test.ts` names them.
 *
 * The switch runs AFTER a table's own `processDataFromClipboard`. A paste by column name makes a full-width row out of
 * every line (`planHeaderPaste`), so the line end became a row of empty cells the switch does not know, and every named
 * column of the row below was emptied. Such a table reads the block through here first. A block its reader leaves as it is
 * goes back whole: the switch takes the line end off, once, and an empty cell at the end of the copy still empties its cell.
 */
export function withoutClipboardEnd<P extends { data: string[][] }>(read: (params: P) => string[][] | null): (params: P) => string[][] | null {
  return (params) => {
    const last = params.data[params.data.length - 1]
    if (params.data.length < 2 || last.length !== 1 || last[0] !== '') return read(params)
    const data = params.data.slice(0, -1)
    const block = read({ ...params, data })
    return block === data ? params.data : block
  }
}
