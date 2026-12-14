import express from 'express'
import helmet from 'helmet'
import multer from 'multer'
import { rateLimit } from 'express-rate-limit'
import { randomUUID, randomBytes, timingSafeEqual } from 'node:crypto'
import {
  db,
  all,
  get,
  authenticate,
  assert,
  hash,
  transact,
  type Row,
} from './db.js'
import { action, snapshot } from './domain.js'
import { z } from 'zod'
export const app = express()
if (process.env.TRUST_LOCAL_PROXY === 'true') app.set('trust proxy', 'loopback')
app.use(helmet(), express.json({ limit: '32kb' }))
const production = process.env.NODE_ENV === 'production'
if (production && !process.env.APP_ORIGIN) throw Error('APP_ORIGIN required')
const cookie = {
  secure: production,
  httpOnly: true,
  sameSite: 'strict' as const,
  path: '/api',
}
const token = (req: express.Request) =>
  hash(req.headers.cookie?.match(/(?:^|; *)hy_session=([a-f0-9]+)/)?.[1] || '')
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (
    req.method !== 'GET' &&
    req.path !== '/api/site/leads' &&
    (req.headers['x-hy'] !== '1' ||
      (production && req.headers.origin !== process.env.APP_ORIGIN))
  )
    return res.sendStatus(403)
  next()
})
app.post(
  '/api/login',
  rateLimit({ windowMs: 600000, limit: 30 }),
  (req, res) => {
    const { email, pass } = z
      .object({ email: z.string().max(254), pass: z.string().max(128) })
      .parse(req.body)
    const u = authenticate(email, pass)
    if (u.role === 'partner')
      assert(get('partner', u.partner).active, '渠道已停用')
    const s = randomBytes(32).toString('hex')
    db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now())
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(
      hash(s),
      u.id,
      Date.now() + 28800000,
    )
    res
      .cookie('hy_session', s, { ...cookie, maxAge: 28800000 })
      .json(snapshot(u))
  },
)
app.post('/api/logout', (req, res) => {
  db.prepare('DELETE FROM sessions WHERE token=?').run(token(req))
  res.clearCookie('hy_session', cookie).json({})
})
app.post(
  '/api/site/leads',
  rateLimit({ windowMs: 60000, limit: 120 }),
  (req, res) => {
    const secret = process.env.SITE_SECRET
    if (
      !secret ||
      secret.length < 32 ||
      !timingSafeEqual(
        Buffer.from(hash(req.headers.authorization || '')),
        Buffer.from(hash('Bearer ' + secret)),
      )
    )
      return res.sendStatus(403)
    const c = all('partner').find(
      (c) => c.code === String(req.body.ref).toUpperCase() && c.active,
    )
    assert(c, '无效推荐码')
    const request = z.string().min(5).max(150).parse(req.body.eventId)
    res.json(
      transact(() => {
        const previous = db
          .prepare('SELECT result FROM requests WHERE uid=? AND request=?')
          .get('site', request)
        if (!previous) {
          action(
            { id: 'site', role: 'site', name: '独立站', created: '' },
            'patient',
            { ...req.body, partner: c.id },
          )
          db.prepare('INSERT INTO requests VALUES(?,?,?)').run(
            'site',
            request,
            'ok',
          )
        }
        return { accepted: true }
      }),
    )
  },
)
app.use('/api', (req, res, next) => {
  const session = db
    .prepare('SELECT uid FROM sessions WHERE token=? AND expires>?')
    .get(token(req), Date.now())
  if (!session) return res.status(401).json({ error: '请登录 / Sign in' })
  const u = get('user', String(session.uid))
  if (!u.active || (u.role === 'partner' && !get('partner', u.partner).active))
    return res.status(401).json({ error: '账号停用 / Account disabled' })
  res.locals.user = u
  next()
})
app.get('/api/state', (_, res) => res.json(snapshot(res.locals.user)))
app.get('/api/files/:id', (req, res) => {
  assert(['admin', 'finance'].includes(res.locals.user.role))
  const f = db
    .prepare('SELECT mime,data FROM files WHERE id=?')
    .get(req.params.id)
  assert(f, '凭证不存在')
  res
    .attachment(
      'receipt.' +
        (f.mime === 'application/pdf'
          ? 'pdf'
          : f.mime === 'image/png'
            ? 'png'
            : 'jpg'),
    )
    .type(String(f.mime))
    .send(Buffer.from(f.data as Uint8Array))
})
app.post(
  '/api/actions/:op',
  multer({
    limits: { files: 1, fileSize: 5242880, fields: 2, fieldSize: 32768 },
  }).single('file'),
  (req, res) => {
    const u: Row = res.locals.user
    const d = req.is('multipart/form-data')
      ? JSON.parse(req.body.payload)
      : req.body
    delete d.file
    const key = z.string().uuid().parse(req.headers['idempotency-key'])
    res.json(
      transact(() => {
        const old = db
          .prepare('SELECT result FROM requests WHERE uid=? AND request=?')
          .get(u.id, key)
        if (old) return JSON.parse(String(old.result))
        if (req.file) {
          assert(
            ['payment', 'settle'].includes(String(req.params.op)) &&
              ['admin', 'finance'].includes(u.role),
          )
          const head = req.file.buffer.subarray(0, 8).toString('hex')
          const mime = head.startsWith('255044462d')
            ? 'application/pdf'
            : head.startsWith('89504e470d0a1a0a')
              ? 'image/png'
              : head.startsWith('ffd8ff')
                ? 'image/jpeg'
                : null
          assert(mime, '只支持 PDF、PNG 或 JPG 凭证')
          d.file = randomUUID()
          db.prepare('INSERT INTO files VALUES(?,?,?)').run(
            d.file,
            mime,
            req.file.buffer,
          )
        }
        const result = action(u, String(req.params.op), d)
        db.prepare('INSERT INTO requests VALUES(?,?,?)').run(
          u.id,
          key,
          JSON.stringify(result),
        )
        return result
      }),
    )
  },
)
app.use(((err, req, res, next) => {
  const msg =
    err instanceof z.ZodError
      ? '请检查字段格式 / Check the form'
      : err instanceof multer.MulterError
        ? '凭证大小上限 5 MB'
        : err.code?.startsWith('ERR_SQLITE')
          ? '记录冲突，请检查账号、推荐码或流水号'
          : err.constructor === Error
            ? err.message
            : '请求无效 / Invalid request'
  res.status(400).json({ error: msg })
}) as express.ErrorRequestHandler)
