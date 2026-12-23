import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { unzipSync } from 'fflate'
import { pathToFileURL } from 'node:url'

export const files = ['restaurants.json', 'dishes.json', 'restaurants.csv', 'dishes.csv', 'intents.json']
export async function download() {
  const res = await fetch(
    'https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip',
    { signal: AbortSignal.timeout(30000) },
  )
  if (!res.ok) throw Error('Dataset HTTP ' + res.status)
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (
    createHash('sha256').update(bytes).digest('hex') !==
    'c05d33d4d9099778d618b759b38c6c995690047e83b50cb12ba56ad35ce5c68f'
  )
    throw Error('Unexpected dataset checksum')
  const archive = unzipSync(bytes)
  mkdirSync('data', { recursive: true })
  for (const name of files) writeFileSync('data/' + name, archive['twiggy_genie_v1/' + name])
  console.log('Verified and unpacked Twiggy Genie v1')
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await download()
