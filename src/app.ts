import { register, care, forms, visibleContent, canDownload } from './care.js'
import express from 'express'
import helmet from 'helmet'
import multer from 'multer'
import { rateLimit } from 'express-rate-limit'
import { randomUUID, randomBytes, timingSafeEqual } from 'node:crypto'
import {
  db,
  all,
  save,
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
const workspace = (req: express.Request) =>
  ['patient', 'partner', 'crm'].includes(String(req.query.space))
    ? String(req.query.space)
    : ''
const cookieKey = (req: express.Request) =>
  'hy_session' + (workspace(req) ? '_' + workspace(req) : '')
const token = (req: express.Request) =>
  hash(
    req.headers.cookie
      ?.split(/; */)
      .find((x) => x.startsWith(cookieKey(req) + '='))
      ?.split('=')[1] || '',
  )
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
    const space = workspace(req)
    assert(
      !space ||
        space === (['patient', 'partner'].includes(u.role) ? u.role : 'crm'),
      '该账号不能从此入口登录',
    )
    db.prepare('DELETE FROM sessions WHERE token=?').run(token(req))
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
      .cookie(cookieKey(req), s, { ...cookie, maxAge: 28800000 })
      .json(snapshot(u))
  },
)
app.post('/api/logout', (req, res) => {
  db.prepare('DELETE FROM sessions WHERE token=?').run(token(req))
  res.clearCookie(cookieKey(req), cookie).json({})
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
          const lead = action(
            { id: 'site', role: 'site', name: '独立站', created: '' },
            'patient',
            { ...req.body, partner: c.id },
          )
          save('ticket', {
            type: 'consult',
            number: 'C-' + randomUUID().slice(0, 10),
            patient: lead.id,
            topic: req.body.need,
            question: '来自独立站的咨询',
            name: req.body.name,
            phone: req.body.contact,
            country: req.body.country,
            status: '待顾问联系',
          })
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
app.get('/api/directory', (_, res) => res.json(visibleContent()))
app.post(
  '/api/register',
  rateLimit({ windowMs: 600000, limit: 12 }),
  (req, res) => res.json(transact(() => register(req.body))),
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
app.get('/api/state', (req, res) => {
  const u = res.locals.user
  if (req.query.portal) {
    assert(u.role === 'admin')
    const c = get('partner', String(req.query.portal))
    return res.json(
      snapshot({
        id: u.id,
        name: c.name,
        role: 'partner',
        partner: c.id,
        created: u.created,
        preview: true,
      }),
    )
  }
  res.json(snapshot(u))
})
app.get('/api/files/:id', (req, res) => {
  assert(canDownload(res.locals.user, req.params.id))
  const f = db
    .prepare('SELECT mime,data FROM files WHERE id=?')
    .get(req.params.id)
  assert(f, '凭证不存在')
  if (
    req.query.preview === '1' &&
    ['image/png', 'image/jpeg'].includes(String(f.mime))
  )
    return res.type(String(f.mime)).send(Buffer.from(f.data as Uint8Array))
  res
    .attachment(
      all('document').find((d) => d.file === req.params.id)?.name ||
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
  (req, res, next) => {
    const medical = ['assessment', 'booking', 'attachment'].includes(
      String(req.params.op),
    )
    if (!req.is('multipart/form-data')) return next()
    const permitted = medical
      ? res.locals.user.role === 'patient'
      : ['admin', 'finance'].includes(res.locals.user.role) &&
        ['payment', 'receipt', 'settle', 'refundDecision'].includes(
          String(req.params.op),
        )
    if (!permitted) return res.status(400).json({ error: '该操作不接收附件' })
    const files = medical ? 20 : 3
    return multer({
      limits: {
        files,
        fileSize: files === 20 ? 52428800 : 5242880,
        fields: 2,
        fieldSize: 32768,
      },
    }).array('file', files)(req, res, next)
  },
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
        const op = String(req.params.op)
        const uploads = (req.files as Express.Multer.File[]) || []
        const medical = ['assessment', 'booking', 'attachment'].includes(op)
        if (medical) assert(u.role === 'patient')
        else
          assert(
            uploads.length <= (op === 'payment' && d.type === '尾款' ? 3 : 1),
            '凭证数量超过限制',
          )
        if (op === 'refundDecision' && uploads.length)
          assert(
            ['全额退款', '部分退款'].includes(d.decision),
            '只有退款可以附带凭证',
          )
        const metadata = uploads.map((upload) => {
          assert(
            medical ||
              (['payment', 'settle', 'refundDecision', 'receipt'].includes(
                op,
              ) &&
                ['admin', 'finance'].includes(u.role)),
          )
          if (!medical)
            assert(
              upload.size <=
                (d.type === '尾款' || op === 'receipt' ? 1048576 : 5242880),
              '尾款单份凭证上限 1 MB，其他凭证上限 5 MB',
            )
          const head = upload.buffer.subarray(0, 8).toString('hex')
          const mime = head.startsWith('255044462d')
            ? 'application/pdf'
            : head.startsWith('89504e470d0a1a0a')
              ? 'image/png'
              : head.startsWith('ffd8ff')
                ? 'image/jpeg'
                : medical &&
                    head.startsWith('504b0304') &&
                    /\.docx$/i.test(upload.originalname)
                  ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                  : medical && head.startsWith('d0cf11e0')
                    ? 'application/msword'
                    : medical &&
                        upload.buffer.subarray(128, 132).toString() === 'DICM'
                      ? 'application/dicom'
                      : medical &&
                          upload.buffer.subarray(8, 12).toString() === 'WEBP'
                        ? 'image/webp'
                        : null
          assert(mime, '文件格式不受支持或内容与格式不符')
          const file = randomUUID()
          db.prepare('INSERT INTO files VALUES(?,?,?)').run(
            file,
            mime,
            upload.buffer,
          )
          return {
            file,
            name: Buffer.from(upload.originalname, 'latin1')
              .toString('utf8')
              .slice(-160),
            size: upload.size,
          }
        })
        delete d.proofs
        if (!medical && metadata.length) {
          d.file = metadata[0].file
          d.proofs = metadata.map((a) => a.file)
        }
        const result = Object.hasOwn(forms, op)
          ? care(u, op, d, medical ? metadata : [])
          : action(u, op, d)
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
        ? '请检查文件数量及大小'
        : err.code?.startsWith('ERR_SQLITE')
          ? '记录冲突，请检查账号、推荐码或流水号'
          : err.constructor === Error
            ? err.message
            : '请求无效 / Invalid request'
  res.status(400).json({ error: msg })
}) as express.ErrorRequestHandler)
