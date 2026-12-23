import { headers } from 'next/headers'
import { REQUEST_PATH_HEADER } from '../session/session'
import { PageProgramLists } from './PageProgramLists'
import { programListsOf } from './page-lists'

/** Stands in the layout of each door, inside its language: the lists that the programs of the page asked for read by themselves (page-lists.ts). */
export async function ProgramLists() {
  return <PageProgramLists lists={programListsOf((await headers()).get(REQUEST_PATH_HEADER))} />
}
