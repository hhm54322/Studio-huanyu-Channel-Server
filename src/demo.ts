import { randomBytes } from 'node:crypto'
import { writeFileSync, mkdirSync } from 'node:fs'
if (process.env.NODE_ENV === 'production') throw Error('Local demo only')
process.env.PROTOTYPE_ESTIMATES = 'true'
process.env.DB_PATH = ':memory:'
const { action } = await import('./domain.js')
const { app } = await import('./app.js')
const { get, save } = await import('./db.js')
const ops = { id: 'system', name: '运营中心', role: 'admin', created: '' }
const act = (op: string, d: any) => action(ops, op, d).id
const pass = randomBytes(18).toString('base64url')
const teams = ['Meridian Health', 'Siam Connect', 'Atlas Care'].map((name, i) =>
  act('partner', {
    name,
    region: ['马来西亚', '泰国', '新加坡'][i],
    rate: [1000, 1250, 1500][i],
    code: ['MY001', 'TH001', 'SG001'][i],
  }),
)
const names = ['林清', 'Lynn Chen', '陆洋', '方敏', 'Meridian']
const accounts = ['admin', 'service', 'guide', 'finance', 'partner'].map(
  (role, i) => {
    const email = role + '@example.com'
    return {
      email,
      id: act('user', { name: names[i], email, role, pass, partner: teams[0] }),
    }
  },
)
for (let i = 0; i < 24; i++) {
  const date = new Date(
    Date.now() - Math.floor((23 - i) * 0.54) * 86400000,
  ).toISOString()
  const p = act('patient', {
    name:
      ['Alex', 'Sam', 'Robin', 'Jordan', 'Taylor', 'Avery'][i % 6] +
      ' · ' +
      (i + 1),
    contact: 'demo' + i + '@example.com',
    need: ['种植牙', '综合体检', '眼科检查'][i % 3],
    partner: teams[i % 3],
    country: ['MY', 'TH', 'SG'][i % 3],
  })
  save('patient', { ...get('patient', p), created: date })
  act('assign', { id: p, owners: [accounts[1].id, accounts[2].id] })
  if (i % 5 === 4) continue
  const id = act('plan', {
    patient: p,
    title: ['种植牙', '综合体检', '眼科检查'][i % 3] + ' · 赴华服务',
    total: 200000 + i * 5000,
    deposit: 50000,
    period: '7 天',
    city: '上海',
    terms: '演示数据',
  })
  if (i % 5 === 3) continue
  act('confirm', { id, note: '演示' })
  if (i % 5 === 2) continue
  const pay = { id, date: date.slice(0, 10), verified: true, payee: '模拟收款' }
  act('payment', { ...pay, ref: 'D' + i, type: '定金', amount: 50000 })
  for (let j = 0; j < 4; j++)
    act('task', {
      id,
      index: j,
      status: i % 5 === 0 ? '已完成' : '进行中',
      owner: accounts[2].id,
      date: date.slice(0, 10),
      note: '模拟安排',
    })
  if (i % 5 === 0) {
    const { db } = await import('./db.js')
    const { randomUUID } = await import('node:crypto')
    const file = randomUUID()
    db.prepare('INSERT INTO files VALUES (?,?,?)').run(
      file,
      'application/pdf',
      Buffer.from('%PDF-1.4\n%%EOF'),
    )
    save('order', { ...get('order', id), stage: 3 })
    act('payment', {
      ...pay,
      ref: 'T' + i,
      type: '尾款',
      amount: 150000 + i * 5000,
      file,
    })
    save('order', { ...get('order', id), stage: 5, discharge: '已交接' })
    act('close', { id, note: '模拟交接' })
  }
}
const patient = (await import('./db.js'))
  .all('patient')
  .find((p) => p.partner === teams[0])!
accounts.push({
  email: 'patient@example.com',
  id: act('user', {
    name: patient.name,
    role: 'patient',
    email: 'patient@example.com',
    patient: patient.id,
    pass,
  }),
})
save('patient', {
  ...patient,
  email: 'patient@example.com',
  gender: '女',
  insurance: '自费',
  complaint: '希望预约牙科种植咨询',
})
for (const content of (await import('./samples.js')).demoContent)
  save('content', content)
mkdirSync('data', { recursive: true, mode: 0o700 })
app.listen(Number(process.env.PORT || 4791), '127.0.0.1', () => {
  writeFileSync(
    'data/demo' + (process.env.PORT || '') + '.txt',
    accounts.map((a) => a.email).join('\n') + '\n' + pass + '\n',
    { mode: 0o600 },
  )
  console.log(
    'Local demo only. Temporary credentials: data/demo' +
      (process.env.PORT || '') +
      '.txt',
  )
})
