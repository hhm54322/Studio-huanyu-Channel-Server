import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { all, assert, db, get, password, save, type Row } from './db.js'
import { action, balance, contactKey } from './domain.js'

const id = z.string().uuid(),
  txt = z.string().trim().min(1).max(2000),
  short = txt.max(120)
const optional = z.string().trim().max(500).optional(),
  date = z.string().date()
const now = () => new Date().toISOString()
const today = () => new Date(Date.now() + 28800000).toISOString().slice(0, 10)
const number = (prefix: string) =>
  prefix + '-' + randomUUID().slice(0, 12).replace('-', '').toUpperCase()
const roles = z.enum([
  'admin',
  'service',
  'finance',
  'guide',
  'partner',
  'patient',
])
const currency = z.number().int().positive().max(1000000000)
const profile = z.object({
  name: short,
  gender: short,
  birth: date.optional(),
  country: short,
  docType: optional,
  docNo: optional,
  contact: short,
  email: z.string().email().max(254).optional(),
  city: optional,
  language: optional,
  need: short,
  complaint: optional,
  insurance: short,
  insuranceOther: optional,
})
const target = z.enum(['assessment', 'meeting', 'order'])
export const categories = [
  '医生',
  '医院',
  '首页',
  '为什么选择中国',
  '信任与常见问题',
  '医疗服务',
  '专科诊疗',
  '疾病中心',
  '治疗方法',
  '牙科',
  '患者案例',
  '保险指南',
  '新闻与资讯',
  '关于我们',
  '赴华流程',
  '签证',
  '网站公告',
] as const
export const stages = [
  '签证办理中',
  '待启程',
  '已启程',
  '已抵达',
  '治疗中',
  '已回国',
  '已结案',
]
export const forms = {
  depositNotice: z.object({ id, ref: short, note: txt }),
  depositCheck: z.object({
    id,
    status: z.enum(['到账确认中', '支付失败', '支付已取消']),
    note: txt,
  }),
  discharge: z.object({ id, note: txt }),
  profile: profile.extend({ patient: id.optional() }),
  consult: z.object({
    topic: short,
    question: txt,
    phone: short,
    country: short,
    name: short,
  }),
  assessment: z.object({
    type: z.enum(['简易询价', '专业评估', '二次意见', '牙科评估']),
    diagnosis: optional,
    stage: optional,
    pathology: optional,
    imaging: optional,
    treatment: optional,
    allergy: optional,
    budget: optional,
    desiredCity: optional,
    visit: optional,
    project: optional,
    preference: optional,
    notes: optional,
    regions: z
      .array(z.enum(['美国', '英国', '澳大利亚']))
      .max(3)
      .optional(),
  }),
  review: z.object({ id, reply: txt, status: short, owner: id.optional() }),
  requestPlan: z.object({ id }),
  revise: z.object({
    id,
    version: z.number().int().positive(),
    title: short,
    city: short,
    period: short,
    terms: txt,
    refund: txt,
    deposit: currency,
    items: z.array(z.number().int().min(0).max(1000000000)).length(5),
  }),
  issuePlan: z.object({
    id,
    title: short,
    city: short,
    period: short,
    terms: txt,
    refund: txt,
    deposit: currency,
    items: z.array(z.number().int().min(0).max(1000000000)).length(5),
  }),
  confirmPlan: z.object({
    id,
    version: z.number().int().positive(),
    agree: z.literal(true),
  }),
  booking: z.object({
    date,
    slot: short,
    language: short,
    name: short,
    phone: short,
    email: z.string().email().optional(),
    country: short,
    need: txt,
  }),
  candidate: z.object({
    id,
    name: optional,
    hospital: optional,
    department: optional,
    title: optional,
    contact: optional,
    availability: optional,
    note: txt,
    owner: short,
    status: z.enum(['待沟通', '沟通中', '无档期', '确认接诊', '重新协调']),
  }),
  arrange: z.object({ id, date, slot: short, note: txt }),
  accept: z.object({ id }),
  change: z.object({
    id,
    type: z.enum(['改期', '取消']),
    note: txt,
    date: date.optional(),
    slot: optional,
  }),
  decide: z.object({ id, accept: z.boolean(), note: txt }),
  publish: z.object({
    id,
    url: z.string().url().max(1000).startsWith('https://'),
    note: txt,
  }),
  complete: z.object({ id, note: txt }),
  attachment: z.object({ id, kind: target }),
  fileReview: z.object({
    id,
    status: z.enum(['已通过', '待补充', '未通过']),
    note: txt,
  }),
  journey: z.object({ id, stage: z.number().int().min(0).max(5), note: txt }),
  followup: z.object({ id, note: txt }),
  refundRequest: z.object({
    id,
    type: z.enum(['取消订单', '申请退款']),
    note: txt,
  }),
  refundDecision: z.object({
    id,
    decision: z.enum(['驳回', '无款取消', '部分退款', '全额退款']),
    note: txt,
    amount: currency.optional(),
    ref: short.optional(),
    payee: short.optional(),
    date: date.optional(),
    verified: z.boolean().optional(),
    file: id.optional(),
  }),
  receipt: z.object({ id, payment: id, file: id }),
  content: z.object({
    id: id.optional(),
    category: z.enum(categories),
    title: short,
    city: optional,
    hospital: optional,
    specialty: optional,
    position: optional,
    body: txt,
    published: z.boolean(),
  }),
  removeContent: z.object({ id }),
  account: z.object({
    id,
    name: short,
    email: z.string().email().toLowerCase(),
    role: roles,
    partner: id.optional(),
    patient: id.optional(),
  }),
  editPartner: z.object({
    id,
    name: short,
    region: short,
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9_-]{3,30}$/),
  }),
}
const patientFields = [
  'name',
  'gender',
  'birth',
  'country',
  'docType',
  'docNo',
  'contact',
  'email',
  'city',
  'language',
  'need',
  'complaint',
  'insurance',
  'insuranceOther',
]
const pick = (o: Row, fields: string[]) =>
  Object.fromEntries(
    fields.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]),
  )
const staff = (u: Row, p: Row) =>
  u.role === 'admin' || (u.role === 'service' && p.owners.includes(u.id))
const self = (u: Row, p: Row) => u.role === 'patient' && u.patient === p.id
const patientOf = (r: Row) => get('patient', r.patient)
const financial = (u: Row) => ['finance', 'admin'].includes(u.role)
const requirePatient = (u: Row) => {
  assert(u.role === 'patient')
  return get('patient', u.patient)
}
export function bindAccount(role: string, patient?: string, ignore?: string) {
  if (role !== 'patient') return undefined
  assert(patient, '请选择患者')
  get('patient', patient)
  assert(
    !all('user').some((x) => x.patient === patient && x.id !== ignore),
    '该患者已有登录账号',
  )
  return patient
}
export function register(data: unknown) {
  const v = z
    .object({
      name: short,
      contact: short,
      country: short,
      need: short,
      email: z.string().email().max(254).toLowerCase(),
      pass: z.string().min(12).max(128),
      ref: short.optional(),
      consent: z.literal(true),
    })
    .parse(data)
  const partner = v.ref
    ? all('partner').find((c) => c.active && c.code === v.ref!.toUpperCase())
    : undefined
  assert(!v.ref || partner, '推荐码无效或已停用')
  const patient = action(
    { id: 'portal', role: 'admin', name: '患者注册', created: now() },
    'patient',
    { ...v, partner: partner?.id },
  ).id
  save('patient', {
    ...get('patient', patient),
    email: v.email,
    source: '患者注册',
  })
  save('user', {
    role: 'patient',
    name: v.name,
    email: v.email,
    secret: password(v.pass),
    patient,
    active: true,
  })
  return { registered: true }
}
function estimate(need: string, regions?: string[]) {
  const total = /牙|dental/i.test(need)
    ? 1280000
    : /肿瘤/.test(need)
      ? 2850000
      : 1480000
  const items = [70, 1.5, 10, 12].map((x) => Math.round((total * x) / 100))
  items.push(total - items.reduce((s, n) => s + n, 0))
  return {
    total: process.env.PROTOTYPE_ESTIMATES === 'true' ? total : null,
    items: process.env.PROTOTYPE_ESTIMATES === 'true' ? items : [],
    period: '7–14 天',
    comparisons:
      process.env.PROTOTYPE_ESTIMATES === 'true'
        ? ['美国', '英国', '澳大利亚'].flatMap((name, i) =>
            !regions?.length || regions.includes(name)
              ? [{ name, amount: Math.round(total * [2.7, 2.2, 2.1][i]) }]
              : [],
          )
        : [],
  }
}
export type Upload = { file: string; name: string; size: number }
function attach(kind: string, r: Row, files: Upload[]) {
  assert(files.length > 0, '请上传资料')
  const n = all('document').filter((f) => f.parent === r.id).length
  assert(n + files.length <= 20, '每条记录最多 20 份资料')
  return files.map((f) =>
    save('document', {
      ...f,
      kind,
      parent: r.id,
      number: r.number,
      patient: r.patient,
      status: '待审核',
    }),
  )
}
function history(r: Row, note: string) {
  const p = patientOf(r)
  p.history.unshift({ at: now(), by: '服务中心', note, visible: false })
  save('patient', p)
}
export function care(u: Row, op: string, input: unknown, files: Upload[] = []) {
  assert(Object.hasOwn(forms, op), '未知操作')
  const d: any = forms[op as keyof typeof forms].parse(input)
  let r: Row
  if (files.length) assert(['assessment', 'booking', 'attachment'].includes(op))
  switch (op) {
    case 'profile': {
      const p =
        u.role === 'patient'
          ? requirePatient(u)
          : get('patient', d.patient || '')
      assert(self(u, p) || staff(u, p))
      assert(!d.birth || d.birth <= today(), '出生日期不能晚于今天')
      assert(
        d.insurance !== '其他保险公司' || d.insuranceOther,
        '请填写保险公司',
      )
      const clean = Object.fromEntries(patientFields.map((k) => [k, d[k]]))
      r = save('patient', { ...p, ...clean, key: contactKey(d.contact) })
      break
    }
    case 'consult':
    case 'followup': {
      const p = requirePatient(u)
      if (op === 'followup') {
        const o = get('order', d.id)
        assert(
          o.patient === p.id &&
            (o.stage >= 5 || o.status === '已结案') &&
            o.status !== '已取消',
          '回国后可发起随访',
        )
      }
      const { id: order, ...fields } = d
      r = save('ticket', {
        ...fields,
        order,
        patient: p.id,
        type: op,
        number: number(op === 'consult' ? 'C' : 'FU'),
        status: op === 'consult' ? '待顾问联系' : '待受理',
      })
      history(r, r.number + ' · ' + (d.question || d.note))
      break
    }
    case 'assessment': {
      const p = requirePatient(u)
      assert(p.gender && p.insurance, '请先完善个人资料和保险信息')
      if (['专业评估', '二次意见'].includes(d.type))
        assert(
          p.email &&
            p.complaint?.length >= 6 &&
            d.regions?.length &&
            files.length,
          '请填写邮箱、至少 6 字病情说明，选择对比地区并上传资料',
        )
      if (d.type !== '牙科评估') delete d.project
      if (d.type === '牙科评估')
        assert(d.project && files.length, '请选择牙科项目并上传影像')
      r = save('ticket', {
        ...d,
        patient: p.id,
        profile: pick(p, patientFields),
        type: 'assessment',
        assessment: d.type,
        number: number('R'),
        status: '待受理',
        ...estimate(d.project ? '牙科' : p.need, d.regions),
      })
      if (files.length) attach('assessment', r, files)
      break
    }
    case 'review': {
      r = get('ticket', d.id)
      const p = patientOf(r)
      assert(staff(u, p))
      const states: Record<string, string[]> = {
        consult: ['待顾问联系', '跟进中', '已联系', '已完成', '已关闭'],
        assessment: ['受理中', '资料待补充', '已反馈'],
        followup: ['已受理', '跟进中', '已回复', '已完成'],
      }
      assert(states[r.type]?.includes(d.status), '无效处理状态')
      if (d.owner) {
        const a = get('user', d.owner)
        assert(a.active && staff(a, p), '请先分配该负责人')
      }
      r = save('ticket', {
        ...r,
        ...d,
        owner: d.owner || u.id,
        updated: now(),
        replies: [
          ...(r.replies || []),
          { status: d.status, reply: d.reply, at: now() },
        ],
      })
      history(r, r.number + ' · ' + d.status + ' · ' + d.reply)
      break
    }
    case 'requestPlan': {
      r = get('ticket', d.id)
      assert(r.type === 'assessment' && self(u, patientOf(r)) && !r.planStatus)
      r = save('ticket', { ...r, planStatus: '待制定', requested: now() })
      break
    }
    case 'issuePlan': {
      const t = get('ticket', d.id)
      assert(
        t.type === 'assessment' &&
          t.planStatus === '待制定' &&
          staff(u, patientOf(t)),
      )
      const total = d.items.reduce((a: number, b: number) => a + b, 0)
      const { id: report, ...fields } = d
      const o = action(u, 'plan', { ...fields, total, patient: t.patient })
      r = save('order', {
        ...get('order', o.id),
        ...fields,
        report,
        profile: t.profile,
        version: 1,
      })
      save('ticket', { ...t, planStatus: '已发送', order: r.id })
      break
    }
    case 'revise': {
      const o = get('order', d.id)
      assert(
        staff(u, patientOf(o)) &&
          o.status === '待确认' &&
          !o.pending &&
          d.version === (o.version || 1),
        '方案已确认或版本已改变',
      )
      const total = currency.parse(
        d.items.reduce((a: number, b: number) => a + b, 0),
      )
      assert(total >= d.deposit, '定金不能超过总价')
      const prior = pick(o, [
        'version',
        'title',
        'city',
        'period',
        'terms',
        'refund',
        'deposit',
        'total',
        'items',
        'created',
      ])
      r = save('order', {
        ...o,
        ...d,
        total,
        version: d.version + 1,
        versions: [...(o.versions || []), prior],
        updated: now(),
      })
      break
    }
    case 'confirmPlan': {
      const o = get('order', d.id)
      assert(
        self(u, patientOf(o)) &&
          o.status === '待确认' &&
          !o.pending &&
          d.version === (o.version || 1),
      )
      r = save('order', {
        ...o,
        status: '待定金',
        confirmation: '患者本人确认 · ' + now(),
        confirmedVersion: d.version,
      })
      break
    }
    case 'booking': {
      const p = requirePatient(u)
      assert(d.date >= today(), '期望日期已过')
      r = save('meeting', {
        ...d,
        patient: p.id,
        number: number('AP'),
        status: '待协调',
        events: [],
      })
      if (files.length) attach('meeting', r, files)
      break
    }
    case 'candidate': {
      const m = get('meeting', d.id)
      assert(staff(u, patientOf(m)) && !['已完成', '已取消'].includes(m.status))
      if (d.status === '确认接诊')
        assert(
          d.name && d.hospital && d.department && d.availability,
          '请补齐接诊医生、医院、科室和可约时间',
        )
      const { id: meeting, ...values } = d
      r = save('coordination', { meeting, ...values, by: u.name })
      if (['确认接诊', '重新协调'].includes(d.status)) {
        if (d.status === '重新协调') {
          assert(!m.request, '请先处理变更申请')
          delete m.url
          delete m.instructions
          m.status = '待协调'
        }
        save('meeting', {
          ...m,
          assigned: d.status === '确认接诊' ? r.id : null,
        })
      }
      break
    }
    case 'arrange':
    case 'accept':
    case 'change':
    case 'decide':
    case 'publish':
    case 'complete': {
      const m = get('meeting', d.id),
        p = patientOf(m)
      assert(['accept', 'change'].includes(op) ? self(u, p) : staff(u, p))
      assert(
        !['已完成', '已取消'].includes(m.status) &&
          (!m.request || op === 'decide'),
        '当前状态不可操作',
      )
      if (op === 'arrange') {
        assert(
          ['待协调', '待患者确认'].includes(m.status) &&
            d.date >= today() &&
            m.assigned,
          '请先确认接诊并检查预约日期',
        )
        Object.assign(m, d, { status: '待患者确认' })
      } else if (op === 'accept') {
        assert(
          m.status === '待患者确认' && m.assigned && m.date >= today(),
          '请联系顾问更新过期预约',
        )
        m.status = '已预约'
      } else if (op === 'change') {
        if (d.type === '改期')
          assert(d.date >= today() && d.slot, '请选择新的期望日期与时段')
        m.request = { ...d, at: now(), prior: m.status }
        m.status = d.type + '申请中'
      } else if (op === 'decide') {
        const req = m.request
        assert(req)
        if (!d.accept) m.status = req.prior
        else if (req.type === '取消') m.status = '已取消'
        else
          Object.assign(m, {
            status: '待协调',
            date: req.date,
            slot: req.slot,
            assigned: null,
          })
        if (d.accept) {
          delete m.url
          delete m.instructions
          delete m.assigned
        }
        m.request = null
        m.note = d.note
      } else if (op === 'publish') {
        assert(
          m.status === '已预约' && m.assigned,
          '请等待患者确认并完成医生协调',
        )
        m.url = d.url
        m.instructions = d.note
        m.status = '会议已发布'
      } else {
        assert(m.status === '会议已发布' && m.assigned)
        m.completion = d.note
        m.status = '已完成'
      }
      m.events.push({
        at: now(),
        status: m.status,
        note: d.note,
        date: m.date,
        slot: m.slot,
      })
      r = save('meeting', m)
      break
    }
    case 'attachment': {
      const obj = get(d.kind === 'assessment' ? 'ticket' : d.kind, d.id)
      assert(
        self(u, patientOf(obj)) &&
          (d.kind !== 'assessment' || obj.type === 'assessment'),
      )
      r = attach(d.kind, obj, files)[0]
      break
    }
    case 'fileReview': {
      const f = get('document', d.id)
      assert(staff(u, patientOf(f)))
      r = save('document', { ...f, ...d, updated: now() })
      break
    }
    case 'depositNotice':
    case 'depositCheck': {
      const o = get('order', d.id)
      assert(o.status === '待定金' && !o.pending, '当前订单无需登记定金')
      if (op === 'depositNotice')
        assert(self(u, patientOf(o)) && o.depositState !== '到账确认中')
      else assert(financial(u))
      const status = op === 'depositNotice' ? '到账确认中' : d.status
      r = save('order', {
        ...o,
        depositState: status,
        notices: [
          ...(o.notices || []),
          { status, ref: d.ref, note: d.note, at: now() },
        ],
      })
      break
    }
    case 'discharge': {
      const o = get('order', d.id)
      assert(staff(u, patientOf(o)) && o.status === '服务中' && o.stage >= 4)
      r = save('order', { ...o, discharge: d.note })
      break
    }
    case 'journey': {
      const o = get('order', d.id)
      assert(
        staff(u, patientOf(o)) ||
          (u.role === 'guide' && o.tasks.some((t: Row) => t.owner === u.id)),
      )
      assert(
        o.status === '服务中' &&
          !o.pending &&
          d.stage >= (o.stage || 0) &&
          d.stage <= (o.stage || 0) + 1,
        '请依次推进服务阶段',
      )
      r = save('order', {
        ...o,
        stage: d.stage,
        events: [
          ...(o.events || []),
          { stage: stages[d.stage], note: d.note, at: now() },
        ],
      })
      break
    }
    case 'refundRequest': {
      const o = get('order', d.id)
      assert(self(u, patientOf(o)) && !o.pending && o.status !== '已取消')
      assert(
        d.type === '取消订单' ? o.status !== '已结案' : balance(o).net > 0,
        '当前无法提交该申请',
      )
      const ticket = save('refund', {
        patient: o.patient,
        order: o.id,
        number: o.number,
        type: d.type,
        note: d.note,
        status: '待处理',
      })
      save('order', { ...o, pending: ticket.id })
      r = ticket
      break
    }
    case 'refundDecision': {
      assert(financial(u))
      const ticket = get('refund', d.id)
      const o = get('order', ticket.order)
      assert(ticket.status === '待处理' && o.pending === ticket.id)
      const net = balance(o).net
      const full = d.decision === '全额退款'
      if (full || d.decision === '部分退款') {
        assert(
          net && d.file && d.verified && d.ref && d.payee && d.date,
          '请核实退款并上传凭证',
        )
        if (!full) assert(d.amount && d.amount < net, '请填写部分退款金额')
        action(
          u,
          'payment',
          { ...d, id: o.id, type: '退款', amount: full ? net : d.amount },
          true,
        )
      } else if (d.decision === '无款取消') assert(!net, '尚有实收款项')
      const next = get('order', o.id)
      delete next.pending
      if ((full && next.status !== '已结案') || d.decision === '无款取消') {
        next.status = '已取消'
        next.reason = d.note
      }
      save('order', next)
      r = save('refund', {
        ...ticket,
        status: d.decision,
        reply: d.note,
        amount: full ? net : d.decision === '部分退款' ? d.amount : 0,
        updated: now(),
      })
      break
    }
    case 'receipt': {
      assert(financial(u))
      const o = get('order', d.id)
      const payment = o.payments.find((x: Row) => x.id === d.payment)
      assert(
        payment && payment.type === '尾款' && !payment.file,
        '仅支持补录缺失的尾款凭证',
      )
      payment.file = d.file
      save('payment', payment)
      r = save('order', o)
      break
    }
    case 'content': {
      assert(u.role === 'admin')
      if (d.id) get('content', d.id)
      r = save('content', { ...d, updated: now() })
      break
    }
    case 'removeContent': {
      assert(u.role === 'admin')
      r = get('content', d.id)
      db.prepare("DELETE FROM records WHERE kind='content' AND id=?").run(d.id)
      break
    }
    case 'account': {
      assert(u.role === 'admin')
      const a = get('user', d.id)
      assert(a.id !== u.id || d.role === 'admin')
      if (d.role === 'partner')
        assert(d.partner && get('partner', d.partner).active)
      r = save('user', {
        ...a,
        ...d,
        partner: d.role === 'partner' ? d.partner : undefined,
        patient: bindAccount(d.role, d.patient, d.id),
      })
      db.prepare('DELETE FROM sessions WHERE uid=?').run(a.id)
      break
    }
    case 'editPartner': {
      assert(u.role === 'admin')
      r = save('partner', { ...get('partner', d.id), ...d })
      break
    }
    default:
      throw Error('未知操作')
  }
  save('audit', { operator: u.name, uid: u.id, op, target: r.id })
  return { id: r.id }
}
export function visibleContent(user?: Row) {
  return all('content').filter((x) => user?.role === 'admin' || x.published)
}
export function careState(u: Row, patients: Row[]) {
  const mine = (r: Row) => patients.some((p) => p.id === r.patient)
  const internal = ['admin', 'service'].includes(u.role),
    patient = u.role === 'patient'
  const permitted = internal || patient
  const meetings = all('meeting').filter(mine)
  return {
    stages,
    categories,
    content: permitted ? visibleContent(u) : [],
    tickets: permitted ? all('ticket').filter(mine) : [],
    consultations: permitted
      ? patients.flatMap((p) =>
          p.history
            .filter((h: Row) => h.visible)
            .map((h: Row) => ({ patient: p.id, note: h.note, at: h.at })),
        )
      : [],
    meetings: meetings.flatMap((m): Row[] => {
      if (internal)
        return [
          {
            ...m,
            coordination: all('coordination').filter((c) => c.meeting === m.id),
          },
        ]
      if (patient) {
        const { assigned, ...external } = m
        return [external]
      }
      if (u.role === 'partner')
        return [
          pick(m, [
            'id',
            'created',
            'number',
            'patient',
            'date',
            'slot',
            'status',
          ]) as Row,
        ]
      return []
    }),
    documents: permitted ? all('document').filter(mine) : [],
    refunds:
      patient || internal || financial(u) ? all('refund').filter(mine) : [],
  }
}
export function patientState(u: Row) {
  const p = requirePatient(u)
  const orders = all('order')
    .filter((o) => o.patient === p.id)
    .map((o) => ({
      ...pick(o, [
        'id',
        'created',
        'number',
        'title',
        'terms',
        'total',
        'deposit',
        'period',
        'city',
        'items',
        'version',
        'report',
        'refund',
        'status',
        'stage',
        'handover',
        'closed',
        'reason',
        'pending',
        'events',
        'effectiveAt',
        'notices',
        'depositState',
        'discharge',
      ]),
      tasks: o.tasks.map((t: Row) =>
        pick(t, ['title', 'by', 'status', 'date', 'external']),
      ),
      payments: o.payments.map((x: Row) => ({
        ...pick(x, ['id', 'type', 'amount', 'date', 'ref', 'payee', 'created']),
        file: x.type === '退款' ? x.file : undefined,
      })),
      balance: balance(o),
    }))
  return {
    ...careState(u, [p]),
    me: pick(u, ['name', 'role', 'email', 'id']),
    patients: [pick(p, ['id', 'created', ...patientFields])],
    orders,
    partners: [],
    users: [],
    commissions: [],
    audit: [],
  }
}
export function canDownload(u: Row, file: string) {
  const doc = all('document').find((f) => f.file === file)
  if (doc) {
    const p = patientOf(doc)
    return self(u, p) || staff(u, p)
  }
  if (financial(u)) return true
  // Only refund proofs can be shared with the patient. Tail receipts are internal.
  return (
    u.role === 'patient' &&
    all('payment').some(
      (x) =>
        x.type === '退款' &&
        x.file === file &&
        get('order', x.order).patient === u.patient,
    )
  )
}
