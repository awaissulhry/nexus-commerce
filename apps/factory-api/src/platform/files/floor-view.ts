import { fileView, type FileView } from './contract'

/**
 * A file as a floor device may read it, and the mark of a file the floor may confirm — ONE place for every floor upload route
 * (owr-f1-wall2: moved here from platform/threads/floor write.ts `asFloorFile` (owr-s5-21) and contract.ts `floorFileView` (owr-f1-wall)).
 *
 * A floor upload runs through the site's SYSTEM uploader (floornotes siteUploader), so the files platform answers with the OFFICE's
 * columns: a floor device gets none of the columns the floor role may not read (files.ts SELECT_FOR.floor leaves out partyId, legalHold,
 * scanEngine, scanFinding, seriesId, sourceFileId) and no price-named key (the `priced` lock flag: a floor upload is the floor's own,
 * never priced; a priced file never goes to a floor — files.ts pricedFileProblem, setPriced takes FLOOR off). All of them are optional
 * in fileView: the contracts hold.
 */
export const NOT_FOR_THE_FLOOR: readonly string[] = ['partyId', 'legalHold', 'scanEngine', 'scanFinding', 'seriesId', 'sourceFileId', 'priced']

/** The floor's view of a file the system uploader answered (see above). */
export const asFloorFile = (file: FileView): FileView => Object.fromEntries(Object.entries(file).filter(([key]) => !NOT_FOR_THE_FLOOR.includes(key))) as FileView

/** The files platform's view without its `priced` lock flag: the schema of a floor route's file answer (no money-named key). */
export const floorFileView = fileView.omit({ priced: true })

/**
 * owr-f1-wall2: the mark of a file a floor device may confirm on a record of `siteId` — shared with the FLOOR of that site, as every
 * floor upload of a work order is born (visibility OFFICE + FLOOR, floorSiteId the work order's site). An office-only file of the same
 * record, available or still pending, lacks it: the floor's lookup does not find it ("File not found.", as an unknown id).
 */
export const sharedWithFloorAt = (siteId: string) => ({ visibility: { has: 'FLOOR' as const }, floorSiteId: siteId })
