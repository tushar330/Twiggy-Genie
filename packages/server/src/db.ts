import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const path = process.env.DB_PATH || 'data/twiggy.db'
if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true })
export const db = new DatabaseSync(path)
db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;')

// SQLite serializes writers here. Never await network or model work inside this callback.
export function transaction<T>(work: () => T): T {
  if (db.isTransaction) return work()
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}

const migrations = ['0001_initial.sql']
transaction(() => {
  const version = Number(db.prepare('PRAGMA user_version').get()!.user_version)
  if (version > migrations.length) throw new Error('Database is newer than this server')
  migrations.slice(version).forEach((file, index) => {
    const migration = new URL('../migrations/' + file, import.meta.url)
    db.exec(readFileSync(migration, 'utf8'))
    db.exec('PRAGMA user_version = ' + (version + index + 1))
  })
})
