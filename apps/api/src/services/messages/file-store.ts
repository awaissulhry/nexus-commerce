/**
 * Messages — where the files WE send are kept: a private bucket (S3 or R2, the keys services/storage.service.ts uses), never
 * the public folder of the server. A buyer's own files are never stored (sources/open-file.ts fetches them when opened).
 *
 * A channel that wants a link (eBay) gets one for ONE file that ends by itself after 7 days; nothing else can be opened with
 * it. Deleting is real: the bytes go, not only the row.
 */
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

const LINK_SECONDS = 7 * 24 * 60 * 60
export const NO_STORE = 'File storage is not set up on this server.'

interface StoreConfig { bucket: string; region: string; endpoint?: string; accessKeyId: string; secretAccessKey: string }
/** The private store of this server; null = none, or half of its keys are missing. */
function storeConfig(): StoreConfig | null {
  const env = (name: string) => process.env[name]?.trim() || null
  const provider = env('STORAGE_PROVIDER')
  if (provider !== 'S3' && provider !== 'R2') return null
  const [bucket, accessKeyId, secretAccessKey, endpoint] = provider === 'R2' ? [env('R2_BUCKET_NAME'), env('R2_ACCESS_KEY_ID'), env('R2_SECRET_ACCESS_KEY'), env('R2_ENDPOINT')]
    : [env('AWS_S3_BUCKET'), env('AWS_ACCESS_KEY_ID'), env('AWS_SECRET_ACCESS_KEY'), null]
  if (!bucket || !accessKeyId || !secretAccessKey || (provider === 'R2' && !endpoint)) return null
  return { bucket, accessKeyId, secretAccessKey, region: provider === 'R2' ? 'auto' : env('AWS_REGION') ?? 'us-east-1', ...(endpoint ? { endpoint } : {}) }
}
/** Why no file can be added; null = the store is there. The page shows it beside the grey button. */
export const fileStoreProblem = (): string | null => (storeConfig() ? null : NO_STORE)

function store(): { client: S3Client; bucket: string } {
  const config = storeConfig()
  if (!config) throw new Error(NO_STORE)
  const { bucket, region, endpoint, accessKeyId, secretAccessKey } = config
  return { bucket, client: new S3Client({ region, ...(endpoint ? { endpoint } : {}), credentials: { accessKeyId, secretAccessKey } }) }
}

export async function putFile(key: string, bytes: Buffer, mime: string): Promise<void> {
  const { client, bucket } = store()
  await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, ContentType: mime }))
}
/** The bytes, or null when the file is not there any more. */
export async function getFile(key: string): Promise<Buffer | null> {
  const { client, bucket } = store()
  try {
    const answer = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }))
    return answer.Body ? Buffer.from(await answer.Body.transformToByteArray()) : null
  } catch (error) {
    if ((error as { name?: string }).name === 'NoSuchKey') return null
    throw error
  }
}
/** Deletes the bytes. Throws when the store does not answer: who erases a person must know that it did not happen. */
export async function removeFiles(keys: readonly string[]): Promise<void> {
  if (!keys.length) return
  const { client, bucket } = store()
  for (const key of keys) await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
}
export async function fileLink(key: string, mime: string): Promise<string> {
  const { client, bucket } = store()
  return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key, ResponseContentType: mime }), { expiresIn: LINK_SECONDS })
}
