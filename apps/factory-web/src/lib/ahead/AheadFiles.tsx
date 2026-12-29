'use client'

import { useEffect } from 'react'
import { fetchAhead } from './fetch-ahead'

/**
 * On a sign-in page: brings the files of the page behind it while the person types (files-of.ts names them), so that page is not waited for file by file
 * after the code. The browser keeps them as it keeps every file of a build. Draws nothing.
 */
export function AheadFiles({ files }: { readonly files: readonly string[] }) {
  useEffect(() => fetchAhead(window, files), [files])
  return null
}
