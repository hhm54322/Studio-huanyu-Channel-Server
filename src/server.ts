import { app } from './app.js'
import { all } from './db.js'
import { action } from './domain.js'
if (!all('user').length) {
  if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD)
    throw Error('首次启动请设置 ADMIN_EMAIL 和 ADMIN_PASSWORD')
  action({ id: 'system', created: '', name: '系统', role: 'admin' }, 'user', {
    email: process.env.ADMIN_EMAIL,
    pass: process.env.ADMIN_PASSWORD,
    name: '运营管理员',
    role: 'admin',
  })
}
app.listen(Number(process.env.PORT || 4791), '127.0.0.1', () =>
  console.log('Channel API ready'),
)
