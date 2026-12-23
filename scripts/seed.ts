import 'dotenv/config'
import { existsSync } from 'node:fs'
import { download, files } from './download.js'
import { seed, seedFixture } from '../packages/server/src/seed.js'
if (process.argv.includes('--fixture')) {
  seedFixture()
  console.log('Smoke-test fixture loaded')
} else {
  if (!files.every((f) => existsSync('data/' + f))) await download()
  seed(process.argv.includes('--csv') ? 'csv' : 'json')
  console.log('Loaded Twiggy Genie v1')
}
