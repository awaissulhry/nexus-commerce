/**
 * owr-s1-f14a (FINISH CHAT 11; prototype dl.js:80 `fileViewer`): how a file of the Files tab opens on the portal — a shared order file in
 * the ONE viewer (its card's Download saves it), a library document as before (its logged preview / download, F-SA-238). Pure.
 */
export type FileOpenWay = 'viewer' | 'save' | 'asBefore'

export function fileOpenOf(input: { readonly library: boolean; readonly mode: 'preview' | 'download'; readonly viewer: boolean; readonly save: boolean }): FileOpenWay {
  if (input.library) return 'asBefore'
  if (input.mode === 'download') return input.save ? 'save' : 'asBefore'
  return input.viewer ? 'viewer' : 'asBefore'
}
