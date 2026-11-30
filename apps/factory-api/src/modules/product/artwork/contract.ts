import { defineContract, output } from '@nexus/factory-domain/core/contracts'
import { artworkAddBody, artworkParams, artworkPatchBody, artworkRowParams, artworkRowView, artworkVersionBody, artworkView } from '@nexus/factory-domain/product/techpack/contracts'

/**
 * owr-s4-7s: the logo rows' route contracts (factory-domain product/techpack/contracts; no money, no person). A write answers the
 * row it changed and the whole list again (`artwork`: the letters follow the rows in, so one change can move them).
 */
const written = output({ row: artworkRowView, artwork: artworkView })

export const readArtworkContract = defineContract({ params: artworkParams, response: { 200: artworkView } })
export const addArtworkContract = defineContract({ params: artworkParams, body: artworkAddBody, response: { 201: written } })
export const patchArtworkContract = defineContract({ params: artworkRowParams, body: artworkPatchBody, response: { 200: written } })
export const moveArtworkContract = defineContract({ params: artworkRowParams, body: artworkVersionBody, response: { 200: written } })
