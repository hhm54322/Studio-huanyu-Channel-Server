import { DatabaseSync } from 'node:sqlite'
import {
  randomUUID,
  randomBytes,
  scryptSync,
  timingSafeEqual,
  createHash,
} from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
const path = process.env.DB_PATH || 'data/channel.db'
mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
export const db = new DatabaseSync(path)
db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000;
CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY,kind TEXT NOT NULL,doc TEXT NOT NULL CHECK(json_valid(doc)));
CREATE INDEX IF NOT EXISTS kinds ON records(kind);
CREATE UNIQUE INDEX IF NOT EXISTS logins ON records(lower(json_extract(doc,'$.email'))) WHERE kind='user';
CREATE UNIQUE INDEX IF NOT EXISTS codes ON records(json_extract(doc,'$.code')) WHERE kind='partner';
CREATE UNIQUE INDEX IF NOT EXISTS contacts ON records(json_extract(doc,'$.key')) WHERE kind='patient';
CREATE UNIQUE INDEX IF NOT EXISTS refs ON records(json_extract(doc,'$.ref')) WHERE kind='payment';
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,uid TEXT,expires INTEGER);
CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, mime TEXT, data BLOB);
CREATE TABLE IF NOT EXISTS requests(uid TEXT,request TEXT,result TEXT, PRIMARY KEY(uid,request));`)
export type Row = { id: string; created: string; [key: string]: any }
export function all(kind: string): Row[] {
  return db
    .prepare('SELECT doc FROM records WHERE kind=? ORDER BY rowid DESC')
    .all(kind)
    .map((x) => JSON.parse(String(x.doc)))
}
export function assert(ok: unknown, msg = '无权执行该操作'): asserts ok {
  if (!ok) throw new Error(msg)
}
export function get(kind: string, id: string): Row {
  const r = db
    .prepare('SELECT doc FROM records WHERE id=? AND kind=?')
    .get(id, kind)
  assert(r, '记录不存在')
  return JSON.parse(String(r.doc))
}
export function save(kind: string, obj: Record<string, any>): Row {
  const doc = { id: randomUUID(), created: new Date().toISOString(), ...obj }
  db.prepare(
    'INSERT INTO records VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET doc=excluded.doc WHERE kind=excluded.kind',
  ).run(doc.id, kind, JSON.stringify(doc))
  return doc
}
export function transact<T>(fn: () => T) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const r = fn()
    db.exec('COMMIT')
    return r
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
export const hash = (s: string) => createHash('sha256').update(s).digest('hex')
export function password(raw: string, salt = randomBytes(16).toString('hex')) {
  return salt + ':' + scryptSync(raw, salt, 64).toString('hex')
}
export function authenticate(email: string, pass: string) {
  const u = all('user').find((x) => x.email === email.toLowerCase())
  const stored = u?.secret || '0'.repeat(32) + ':' + '0'.repeat(128)
  const valid = timingSafeEqual(
    Buffer.from(stored),
    Buffer.from(password(pass, stored.split(':')[0])),
  )
  assert(valid && u?.active, '账号或密码错误')
  return u
}
export function publicUser({ secret, ...rest }: Row) {
  return rest
}
