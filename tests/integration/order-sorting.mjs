import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '../../server/node_modules/@prisma/client/default.js'
import bcrypt from '../../server/node_modules/bcryptjs/index.js'

const base = process.env.VERIFY_URL || 'http://127.0.0.1:8183'
// Direct fixture writes are allowed only in the disposable verification database.
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1):818[123]$/)
assert.equal(process.env.VERIFICATION_INSTANCE, 'service-center-isolated-tests')
const connection = new URL(process.env.DATABASE_URL)
assert.ok(['localhost', '127.0.0.1'].includes(connection.hostname))
assert.match(connection.pathname, /^\/service_center_verify(?:_[a-z]+)?$/)

const db = new PrismaClient()
const prefix = `sort-${randomUUID()}`
// La búsqueda de A01 debe coincidir con el modelo, nunca con el UUID de la prueba.
const orderPrefix = prefix.replace(/\d/g, digit => 'ghijklmnop'[Number(digit)])
const id = key => `${prefix}-${key}`
let token
async function request(query = '') {
  const response = await fetch(`${base}/api/orders?${query}`, { headers: { Authorization: `Bearer ${token}` } })
  const body = await response.json()
  assert.equal(response.status, 200, JSON.stringify(body))
  return body
}
const qs = fields => new URLSearchParams(fields).toString()

test('ordenación global de órdenes en PostgreSQL y HTTP', async t => {
  try {
    const health = await fetch(`${base}/api/health`).then(response => response.json())
    assert.equal(health.verification, 'service-center-isolated-tests')
    const password = 'Sort-verification-2026'
    await db.user.create({ data: { id: id('admin'), name: 'Sorting verification', role: 'admin', password: bcrypt.hashSync(password, 4) } })
    const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profileId: id('admin'), password }) })
    assert.equal(login.status, 200)
    token = (await login.json()).token

    const fixtures = [
      ['a', 'OS9999', 'Zoé', 'Samsung', 'A02', 'revision', false, 'recibido', 10, false, 20],
      ['b', 'OS10000', 'Ana', 'Apple', 'Z10', 'visible', false, 'terminado', 2, true, 21],
      ['c', 'OS0100', 'Ñora', 'Apple', 'A20', 'visible', true, 'entregado', 100, false, 19],
      ['d', 'OS0101', 'Nora', 'Samsung', 'A01', 'visible', false, 'en_revision', 2, false, 22],
      ['e', 'OS0102', 'Álvaro', 'Motorola', 'G01', 'revision', false, 'en_reparacion', 30, true, 18],
      ['f', 'OS0103', 'ana', 'Apple', 'A10', 'visible', false, 'presupuesto', 2, false, 23],
      ['g', 'OS0104', 'Oscar', 'Samsung', 'A01', 'revision', false, 'falta_repuestos', 0, false, 22],
      ['h', 'OS0105', 'Ernesto', 'Motorola', 'G02', 'visible', false, 'en_tercero', 5, true, 17],
      ['i', 'OS0106', 'Marta', 'Apple', 'A30', 'visible', false, 'devuelto_externo', 20, true, 16],
      ['j', 'OS0107', 'Luis', 'Apple', 'A40', 'visible', false, 'presupuesto_rechazado', 15, true, 15],
    ]
    await db.customer.createMany({ data: fixtures.map(([key, , fullName], index) => ({ id: id(`customer-${key}`), fullName, dni: String(30111000 + index), phone: '1100000000' })) })
    await db.order.createMany({ data: fixtures.map(([key, orderNumber, , brand, model, diagnosisType, isLegacy, status, price, notified, day]) => ({
      id: id(key), orderNumber: `${orderPrefix}-${orderNumber}`, customerId: id(`customer-${key}`), deviceType: prefix,
      brand, model, diagnosisType, isLegacy, status, price, notified, confirmed: key !== 'f', pattern: [], createdAt: new Date(`2026-11-${day}T12:00:00Z`),
    })) })

    const expected = {
      orderNumber: ['c d e f g h i j a b', 'b a j i h g f e d c'],
      customerName: ['e f b h j i d c g a', 'a g c d i j h f b e'],
      model: ['f c i j b e h d g a', 'a d g h e b j i c f'],
      diagnosisType: ['c f d b h i j g a e', 'g a e f d b h i j c'],
      price: ['g f d b h a j i e c', 'c e i j a h f d b g'],
      status: ['e d h c g b f j a i', 'i a j f b g c h d e'],
      notified: ['f d g a c b e h i j', 'b e h i j f d g a c'],
      createdAt: ['j i h e c a b d g f', 'f d g b a c e h i j'],
    }
    for (const [sortKey, directions] of Object.entries(expected)) {
      for (const [index, sortDir] of ['asc', 'desc'].entries()) {
        await t.test(`${sortKey} ${sortDir}: valor visible y desempate estable antes de paginar`, async () => {
          const actual = []
          for (let offset = 0; offset < 10; offset += 3) {
            const page = await request(qs({ deviceType: prefix, sortKey, sortDir, limit: 3, offset }))
            assert.equal(page.total, 10)
            actual.push(...page.orders.map(order => order.id))
          }
          assert.deepEqual(actual, directions[index].split(' ').map(id))
        })
      }
    }
    await t.test('sin parámetros conserva fecha descendente y total aunque la página esté vacía', async () => {
      const page = await request(qs({ deviceType: prefix, limit: 50 }))
      assert.deepEqual(page.orders.map(order => order.id), expected.createdAt[1].split(' ').map(id))
      const empty = await request(qs({ deviceType: prefix, offset: 100 }))
      assert.deepEqual(empty, { orders: [], total: 10 })
      const noMatches = await request(qs({ deviceType: `${prefix}-missing` }))
      assert.deepEqual(noMatches, { orders: [], total: 0 })
    })

    await t.test('conserva búsqueda, DNI, fechas, cliente y filtros de recepción en el mismo total', async () => {
      const cases = [
        [{ q: 'zOé' }, 'a'], [{ q: '30.111.003' }, 'd'], [{ q: 'a01', brand: 'Samsung' }, 'd g'],
        [{ customerId: id('customer-b') }, 'b'], [{ from: '2026-11-22', to: '2026-11-22' }, 'd g'],
        [{ onlyNotNotified: '1' }, 'f'], [{ onlyNotified: '1' }, 'b'],
        [{ status: 'terminado', onlyNotNotified: '1' }, ''], [{ status: 'recibido', onlyNotConfirmed: '1' }, 'f'],
      ]
      for (const [filters, keys] of cases) {
        const page = await request(qs({ deviceType: prefix, sortKey: 'createdAt', sortDir: 'desc', ...filters }))
        const wanted = keys ? keys.split(' ').map(id) : []
        assert.deepEqual(page.orders.map(order => order.id), wanted, JSON.stringify(filters))
        assert.equal(page.total, wanted.length)
      }
      const injection = await request(qs({ deviceType: prefix, q: "' OR 1=1 --" }))
      assert.deepEqual(injection, { orders: [], total: 0 })
      await db.order.update({ where: { id: id('b') }, data: { deletedAt: new Date() } })
      assert.deepEqual(await request(qs({ deviceType: prefix, customerId: id('customer-b') })), { orders: [], total: 0 })
    })

    await t.test('125 órdenes: tres páginas globales sin huecos ni duplicados, en ambas direcciones', async () => {
      await db.customer.create({ data: { id: id('bulk-customer'), fullName: 'Bulk sort', dni: '30111222' } })
      await db.order.createMany({ data: Array.from({ length: 125 }, (_, index) => ({ id: id(`bulk-${index}`), orderNumber: `${prefix}-B${index}`, customerId: id('bulk-customer'), pattern: [], price: 125 - index, createdAt: new Date(Date.UTC(2026, 10, 1, 12, index)) })) })
      for (const sortDir of ['asc', 'desc']) {
        const actual = []
        for (const offset of [0, 50, 100]) {
          const page = await request(qs({ customerId: id('bulk-customer'), sortKey: 'price', sortDir, limit: 50, offset }))
          assert.equal(page.total, 125)
          assert.equal(page.orders.length, offset === 100 ? 25 : 50)
          actual.push(...page.orders.map(order => order.id))
        }
        assert.deepEqual(actual, Array.from({ length: 125 }, (_, index) => id(`bulk-${sortDir === 'asc' ? 124 - index : index}`)))
        assert.equal(new Set(actual).size, 125)
      }
    })
  } finally {
    await db.order.deleteMany({ where: { id: { startsWith: prefix } } })
    await db.customer.deleteMany({ where: { id: { startsWith: prefix } } })
    await db.user.deleteMany({ where: { id: id('admin') } })
    await db.$disconnect()
  }
})
