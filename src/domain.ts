import { bindAccount, careState, patientState } from './care.js'
import { randomUUID } from 'node:crypto'
import {
  db,
  all,
  get,
  save,
  assert,
  password,
  publicUser,
  type Row,
} from './db.js'
import { z } from 'zod'
const str = z.string().trim().min(1).max(500)
const id = z.string().uuid()
const cents = z.number().int().min(1).max(1000000000)
const rate = z.number().int().min(0).max(10000)
const roles = z.enum([
  'admin',
  'service',
  'guide',
  'finance',
  'partner',
  'patient',
])
export const tasks = ['签证', '机票酒店', '医院预约', '地陪']
const lead = {
  name: str.max(120),
  contact: str.max(160),
  country: str.max(80),
  need: str,
  partner: id.optional(),
}
const memo = str.max(2000)
const schemas = {
  partner: z.object({
    name: str,
    region: str,
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9_-]{3,30}$/),
    rate,
  }),
  rate: z.object({ id, rate }),
  togglePartner: z.object({ id }),
  user: z.object({
    name: str,
    email: z.string().trim().email().toLowerCase(),
    role: roles,
    patient: id.optional(),
    partner: id.optional(),
    pass: z.string().min(12).max(128),
  }),
  toggleUser: z.object({ id }),
  reset: z.object({ id, pass: z.string().min(12).max(128) }),
  patient: z.object(lead),
  transfer: z.object({ id, partner: id, note: memo }),
  assign: z.object({ id, owners: z.array(id).min(1).max(10) }),
  follow: z.object({
    id,
    note: memo,
    visible: z.boolean(),
    next: z.string().date().optional(),
  }),
  plan: z.object({
    patient: id,
    title: str,
    city: str,
    period: str,
    terms: memo,
    total: cents,
    deposit: cents,
  }),
  confirm: z.object({ id, note: memo }),
  payment: z.object({
    id,
    type: z.enum(['定金', '尾款', '退款', '开票']),
    amount: cents,
    ref: str,
    payee: str,
    date: z.string().date(),
    verified: z.literal(true),
    file: id.optional(),
    proofs: z.array(id).max(3).optional(),
  }),
  task: z.object({
    id,
    external: z.string().max(1000).optional(),
    index: z.number().int().min(0).max(3),
    owner: id,
    date: z.string().date(),
    note: memo,
    status: z.enum(['待处理', '进行中', '待补资料', '已完成', '无需办理']),
  }),
  cancel: z.object({ id, note: memo }),
  close: z.object({ id, note: memo }),
  settle: z.object({ id, ref: str, file: id }),
}
export function balance(o: Row) {
  const sum = (type: string) =>
    o.payments.reduce(
      (n: number, x: Row) => n + (x.type === type ? x.amount : 0),
      0,
    )
  const paid = sum('定金') + sum('尾款'),
    refund = sum('退款')
  return {
    paid,
    refund,
    due: o.total - paid,
    net: paid - refund,
    invoiced: sum('开票'),
    depositPaid: sum('定金'),
  }
}
const partnerOK = (pid: string) => {
  const c = get('partner', pid)
  assert(c.active, '渠道已停用')
  return c
}
const staff = (u: Row) => ['admin', 'service'].includes(u.role)
const owns = (u: Row, p: Row) =>
  u.role === 'admin' || (u.role === 'service' && p.owners.includes(u.id))
const manages = (u: Row, o: Row) => owns(u, get('patient', o.patient))
export function contactKey(contact: string) {
  const s = contact.trim().toLowerCase()
  if (s.includes('@')) return z.string().email().parse(s)
  const digits = s.replace(/[ ()-]/g, '').replace(/^00/, '+')
  assert(
    /^\+?[0-9]{7,16}$/.test(digits),
    '请填写带区号的电话或邮箱 / Invalid phone or email',
  )
  return digits.replace(/^\+/, '')
}
export function action(u: Row, op: string, input: any, reviewed = false) {
  assert(Object.hasOwn(schemas, op), '未知操作')
  const d: any = schemas[op as keyof typeof schemas].parse(input)
  const admin = u.role === 'admin',
    finance = admin || u.role === 'finance'
  let r: Row
  switch (op) {
    case 'partner':
      assert(admin)
      r = save('partner', { ...d, active: true })
      break
    case 'rate':
    case 'togglePartner': {
      assert(admin)
      const c = get('partner', d.id)
      if (op === 'togglePartner' && c.active)
        for (const account of all('user').filter((a) => a.partner === c.id))
          db.prepare('DELETE FROM sessions WHERE uid=?').run(account.id)
      r = save('partner', {
        ...c,
        ...(op === 'rate' ? { rate: d.rate } : { active: !c.active }),
      })
      break
    }
    case 'user': {
      assert(admin)
      const { pass, ...v } = d
      if (v.role === 'partner') partnerOK(v.partner || '')
      else delete v.partner
      v.patient = bindAccount(v.role, v.patient)
      r = save('user', { ...v, active: true, secret: password(pass) })
      break
    }
    case 'reset':
    case 'toggleUser': {
      assert(admin)
      const a = get('user', d.id)
      assert(op === 'reset' || u.id !== a.id, '不能停用当前账号')
      r = save('user', {
        ...a,
        ...(op === 'reset'
          ? { secret: password(d.pass) }
          : { active: !a.active }),
      })
      db.prepare('DELETE FROM sessions WHERE uid=?').run(a.id)
      break
    }
    case 'patient': {
      assert(staff(u) || u.role === 'partner' || u.role === 'site')
      const partner = u.role === 'partner' ? u.partner : d.partner
      if (partner) partnerOK(partner)
      const key = contactKey(d.contact)
      if (u.role === 'site') {
        const existing = all('patient').find((p) => p.key === key)
        if (existing) {
          existing.history.unshift({
            at: new Date().toISOString(),
            by: '独立站',
            visible: false,
            note:
              '再次咨询 · ' +
              d.need +
              ' · 推荐来源 ' +
              partnerOK(partner).name +
              '，原归属不变',
          })
          r = save('patient', existing)
          break
        }
      }
      assert(
        !all('patient').some((p) => p.key === key),
        '联系方式已登记，请联系运营 / Contact already registered',
      )
      r = save('patient', {
        ...d,
        key,
        partner,
        first: partner,
        source:
          u.role === 'site'
            ? '推广链接'
            : u.role === 'partner'
              ? '渠道录入'
              : '后台录入',
        owners: u.role === 'service' ? [u.id] : [],
        history: [],
      })
      break
    }
    case 'transfer':
    case 'assign':
    case 'follow': {
      const p = get('patient', d.id)
      assert(admin || (op === 'follow' && owns(u, p)))
      let note = d.note
      if (op === 'transfer') {
        assert(p.partner !== d.partner, '已归属当前渠道')
        partnerOK(d.partner)
        note =
          (p.partner ? get('partner', p.partner).name : '直属') +
          ' → ' +
          get('partner', d.partner).name +
          ' · ' +
          note
        p.partner = d.partner
      }
      if (op === 'assign') {
        p.owners = [...new Set(d.owners)]
        note =
          '分配负责人：' +
          p.owners
            .map((x: string) => {
              const a = get('user', x)
              assert(a.active && ['service', 'guide'].includes(a.role))
              return a.name
            })
            .join('、')
      }
      p.history.unshift({
        at: new Date().toISOString(),
        by: u.name,
        note,
        next: d.next,
        visible: op === 'follow' && d.visible,
      })
      r = save('patient', p)
      break
    }
    case 'plan': {
      const p = get('patient', d.patient)
      assert(owns(u, p))
      assert(d.total >= d.deposit, '定金不能超过总价')
      r = save('order', {
        ...d,
        number: 'HY' + randomUUID().slice(0, 8).toUpperCase(),
        version: 1,
        stage: 0,
        status: '待确认',
        payments: [],
        tasks: tasks.map((title) => ({ title, status: '待处理' })),
      })
      break
    }
    case 'confirm':
    case 'payment':
    case 'task':
    case 'cancel':
    case 'close': {
      const o = get('order', d.id),
        p = get('patient', o.patient),
        b = balance(o)
      assert(
        !o.pending || reviewed || op === 'task',
        '请先处理患者的取消或退款申请',
      )
      const lateRefund =
        o.status === '已结案' && op === 'payment' && d.type === '退款'
      assert(
        (op === 'payment' && o.status === '已结案' && d.type === '开票') ||
          lateRefund ||
          !['已取消', '已结案'].includes(o.status),
        '订单已结束',
      )
      if (op === 'confirm') {
        assert(manages(u, o) && o.status === '待确认')
        o.confirmation = d.note
        o.confirmedVersion = o.version || 1
        o.status = '待定金'
      }
      if (op === 'payment') {
        assert(finance && o.status !== '待确认')
        assert(
          d.date <= new Date(Date.now() + 28800000).toISOString().slice(0, 10),
          '日期不正确',
        )
        if (d.type === '定金') {
          assert(
            o.status === '待定金' && d.amount === o.deposit,
            '请足额登记定金',
          )
          o.status = '服务中'
          o.depositState = '已到账'
          o.effectiveAt = new Date().toISOString()
        } else
          assert(
            o.status === '服务中' ||
              (o.status === '已结案' && d.type === '开票') ||
              lateRefund,
          )
        if (d.type === '尾款')
          assert(
            o.stage >= 3 && d.file && d.amount <= b.due,
            '请先确认患者抵达、上传尾款凭证并核对未收金额',
          )
        if (d.type === '退款') assert(d.amount <= b.net, '退款超过净收款')
        if (d.type === '开票')
          assert(d.amount <= b.net - b.invoiced, '开票金额超过可开金额')
        const { id: order, ...fields } = d
        const entry = save('payment', { ...fields, order, by: u.name })
        o.payments.push(entry)
        if (lateRefund) {
          const ledger = all('commission').filter((c) => c.order === o.id)
          const source = ledger.find((c) => !c.adjustment)
          if (source) {
            const base = b.net - d.amount
            const amount =
              Math.round((base * source.rate) / 10000) -
              ledger.reduce((v, c) => v + c.amount, 0)
            if (!source.settled) {
              // Keep the original settlement basis and a dated history for any pre-payout deductions.
              save('commission', {
                ...source,
                originalBase: source.originalBase ?? source.base,
                originalAmount: source.originalAmount ?? source.amount,
                reductions: [
                  ...(source.reductions || []),
                  { payment: entry.id, amount, at: entry.created },
                ],
                base,
                amount: source.amount + amount,
              })
            } else if (amount !== 0)
              save('commission', {
                order: o.id,
                number: o.number,
                partner: source.partner,
                channel: source.channel,
                rate: source.rate,
                base: -d.amount,
                amount,
                status: '待追回',
                adjustment: source.id,
                refund: entry.id,
              })
          }
        }
      }
      if (op === 'task') {
        assert(o.status === '服务中')
        const task = o.tasks[d.index],
          a = get('user', d.owner)
        assert(
          manages(u, o) ||
            (u.role === 'guide' && task.owner === u.id && d.owner === u.id),
        )
        assert(a.active && ['guide', 'service', 'admin'].includes(a.role))
        o.tasks[d.index] = {
          title: task.title,
          owner: a.id,
          by: a.name,
          external: d.external,
          status: d.status,
          note: d.note,
          date: d.date,
        }
      }
      if (op === 'cancel') {
        assert(finance && b.net === 0, '请先退清已收款项')
        o.status = '已取消'
        o.reason = d.note
      }
      if (op === 'close') {
        assert(finance && o.status === '服务中')
        assert(
          o.stage === 5 &&
            o.discharge &&
            o.payments.every((a: Row) => a.type !== '尾款' || a.file) &&
            !b.due &&
            b.net > 0 &&
            o.tasks.every((t: Row) =>
              ['已完成', '无需办理'].includes(t.status),
            ),
          '请发布出院交接说明，核实已回国、尾款及凭证齐全、服务完成',
        )
        o.status = '已结案'
        o.stage = 6
        o.handover = d.note
        o.closed = new Date().toISOString()
        if (p.partner) {
          const c = get('partner', p.partner)
          save('commission', {
            order: o.id,
            version: o.confirmedVersion || 1,
            contractTotal: o.total,
            number: o.number,
            partner: c.id,
            channel: c.name,
            rate: c.rate,
            base: b.net,
            amount: Math.round((b.net * c.rate) / 10000),
            status: '待结算',
          })
        }
      }
      r = save('order', o)
      break
    }
    case 'settle': {
      assert(finance)
      const c = get('commission', d.id)
      assert(!c.settled, '已结算')

      r = save('commission', {
        ...c,
        ref: d.ref,
        file: d.file,
        status: c.adjustment ? '已冲抵' : '已结算',
        settled: new Date().toISOString(),
      })
      break
    }
    default:
      throw Error('未知操作')
  }
  save('audit', {
    operator: u.name,
    uid: u.id,
    op,
    target: r.id,
    detail: op === 'rate' ? d.rate : op === 'transfer' ? d.note : undefined,
  })
  return { id: r.id }
}
export function snapshot(u: Row): any {
  if (u.role === 'patient') return patientState(u)
  const admin = u.role === 'admin',
    partner = u.role === 'partner',
    guide = u.role === 'guide',
    finance = u.role === 'finance'
  if (partner) partnerOK(u.partner)
  const orders = all('order'),
    users = all('user')
  const mine = orders.filter((o) => o.tasks.some((t: Row) => t.owner === u.id))
  const patients = all('patient').filter(
    (p) =>
      owns(u, p) ||
      finance ||
      (partner && p.partner === u.partner) ||
      (guide && mine.some((o) => o.patient === p.id)),
  )
  const visible = orders.filter(
    (o) =>
      patients.some((p) => p.id === o.patient) && (!guide || mine.includes(o)),
  )
  return {
    ...careState(u, patients),
    me: publicUser(u),
    users: admin
      ? users.map(publicUser)
      : staff(u)
        ? users
            .filter(
              (a) => a.active && ['admin', 'service', 'guide'].includes(a.role),
            )
            .map(({ id, name, role }) => ({ id, name, role }))
        : [],
    partners: all('partner')
      .filter((c) => !guide && (!partner || c.id === u.partner))
      .map((c) =>
        u.role === 'service' ? { id: c.id, name: c.name, active: c.active } : c,
      ),
    patients: patients.map((p) => {
      const { id, name, contact, country, need, created } = p
      if (guide) return { id, name, contact }
      if (finance) return { id, name, partner: p.partner, created }
      if (partner)
        return {
          id,
          name,
          contact,
          country,
          need,
          created,
          history: p.history.filter((h: Row) => h.visible),
          owners: p.owners.map(
            (x: string) => users.find((a) => a.id === x)?.name,
          ),
        }
      return p
    }),
    orders: visible.map((o) => {
      const {
        id,
        patient,
        title,
        city,
        period,
        total,
        deposit,
        number,
        status,
        created,
      } = o
      if (guide)
        return {
          id,
          patient,
          number,
          stage: o.stage,
          status,
          tasks: o.tasks
            .map((t: Row, index: number) => ({ ...t, index }))
            .filter((t: Row) => t.owner === u.id),
        }
      if (partner)
        return {
          id,
          patient,
          stage: o.stage,
          events: o.events,
          title,
          city,
          period,
          number,
          status,
          created,
          tasks: o.tasks.map(({ title, status, date, by, external }: Row) => ({
            external,
            title,
            status,
            date,
            by,
          })),
        }
      if (!admin && !finance)
        return {
          id,
          patient,
          stage: o.stage,
          events: o.events,
          title,
          city,
          period,
          total,
          deposit,
          number,
          status,
          created,
          versions: o.versions,
          version: o.version,
          effectiveAt: o.effectiveAt,
          terms: o.terms,
          refund: o.refund,
          items: o.items,
          discharge: o.discharge,
          depositState: o.depositState,
          pending: o.pending,
          tasks: o.tasks,
          balance: balance(o),
        }
      return { ...o, balance: balance(o) }
    }),
    commissions: all('commission')
      .filter((c) => admin || finance || (partner && c.partner === u.partner))
      .map((c) =>
        partner
          ? {
              id: c.id,
              created: c.created,
              settled: c.settled,
              number: c.number,
              amount: c.amount,
              rate: c.rate,
              base: c.base,
              status: c.status,
            }
          : c,
      ),
    audit: admin ? all('audit').slice(0, 300) : [],
  }
}
