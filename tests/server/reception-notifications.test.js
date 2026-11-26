import { createECDH, randomBytes, randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createReceptionNotifications, validPushSubscription, validVapidKeys } from '../../server/reception-notifications.js'

const key = createECDH('prime256v1')
key.generateKeys()
const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/example', keys: { p256dh: key.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') } }
const user = { id: 'reception', role: 'recepcion', active: true, password: 'not-a-default-password-hash' }
const baseOrder = { id: 'order', orderNumber: 'OS100', status: 'recibido', price: 0, brand: 'Marca', model: 'Modelo', customer: { fullName: 'Secret customer' }, pin: '1234', spareParts: [] }

function database() {
  const rows = { config: [], order: [{ ...baseOrder }], receptionTask: [], receptionTaskRead: [], pushSubscription: [], pushDelivery: [], user: [{ ...user }] }
  const matches = (row, where = {}) => Object.entries(where).every(([field, expected]) => {
    if (expected && typeof expected === 'object' && !(expected instanceof Date)) {
      if ('not' in expected) return row[field] !== expected.not
      if ('in' in expected) return expected.in.includes(row[field])
      if ('notIn' in expected) return !expected.notIn.includes(row[field])
      if ('lte' in expected) return row[field] <= expected.lte
      return matches(row, expected)
    }
    return row[field] === expected || expected === null && row[field] == null
  })
  const apply = (row, data) => { for (const [key, value] of Object.entries(data)) row[key] = value && typeof value === 'object' && 'increment' in value ? row[key] + value.increment : value; return row }
  const db = { rows, $transaction: work => work(db) }
  for (const name of Object.keys(rows)) db[name] = {
    findUnique: async ({ where }) => rows[name].find(row => matches(row, where)) || null,
    findMany: async ({ where = {}, take } = {}) => rows[name].filter(row => matches(row, where)).slice(0, take),
    create: async ({ data }) => { const row = { id: randomUUID(), createdAt: new Date(), readAt: new Date(), ...data }; rows[name].push(row); return row },
    createMany: async ({ data }) => { for (const row of data) await db[name].create({ data: row }); return { count: data.length } },
    update: async ({ where, data }) => apply(rows[name].find(row => matches(row, where)), data),
    updateMany: async ({ where, data }) => { const found = rows[name].filter(row => matches(row, where)); found.forEach(row => apply(row, data)); return { count: found.length } },
    deleteMany: async ({ where }) => { const found = rows[name].filter(row => matches(row, where)); rows[name] = rows[name].filter(row => !matches(row, where)); return { count: found.length } },
    upsert: async ({ where, create, update }) => {
      const row = rows[name].find(row => matches(row, where))
      return row ? apply(row, update) : db[name].create({ data: create })
    },
  }
  return db
}
function setup(db = database()) {
  const sender = vi.fn().mockResolvedValue({})
  const logError = vi.fn()
  const worker = createReceptionNotifications({ prisma: db, sessionVersion: user => user.password, secret: 'secret', sender, logError })
  const subscribe = (userId = user.id, authVersion = user.password) => db.pushSubscription.create({ data: { userId, authVersion, endpoint: subscription.endpoint, subscription } })
  const cycle = async () => { worker.start(); await vi.advanceTimersByTimeAsync(0); await worker.stop() }
  return { db, sender, worker, cycle, subscribe, logError }
}
afterEach(() => { vi.useRealTimers() })

describe('Seguridad de Web Push', () => {
  it('valida claves de curva y endpoints de proveedores; rechaza red interna y credenciales', () => {
    expect(validPushSubscription(subscription)).toBe(true)
    for (const endpoint of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://fcm.googleapis.com.evil.test/x', 'https://user@fcm.googleapis.com/x', 'https://web.push.apple.com:444/x', 'https://[::1]/x']) expect(validPushSubscription({ ...subscription, endpoint })).toBe(false)
    expect(validPushSubscription({ ...subscription, keys: { ...subscription.keys, p256dh: Buffer.alloc(65).toString('base64url') } })).toBe(false)
    const keys = { publicKey: key.getPublicKey().toString('base64url'), privateKey: key.getPrivateKey().toString('base64url') }
    expect(validVapidKeys(keys)).toBe(true)
    expect(validVapidKeys({ ...keys, privateKey: randomBytes(32).toString('base64url') })).toBe(false)
  })
})
describe('Cola durable de recepción', () => {
  it('establece línea base sin avisos y no repite tareas ni entrega tras reiniciar', async () => {
    vi.useFakeTimers()
    const state = setup()
    state.db.rows.order[0].status = 'presupuesto'
    await state.subscribe()
    await state.worker.changed()
    expect(state.db.rows.receptionTask).toHaveLength(1)
    expect(state.db.rows.pushDelivery).toHaveLength(0)
    state.db.rows.order[0].price = 50
    await state.worker.changed('technician')
    await state.worker.changed('technician')
    expect(state.db.rows.pushDelivery).toHaveLength(1)
    await state.cycle()
    expect(state.db.rows.config.filter(row => row.key === 'reception-push-vapid').map(row => validVapidKeys(row.value))).toEqual([true])
    expect(state.logError.mock.calls).toEqual([])
    expect(state.sender).toHaveBeenCalledOnce()
    const payload = JSON.parse(state.sender.mock.calls[0][1])
    expect(payload).toMatchObject({ orderId: 'order', recipientId: 'reception', body: 'Marca Modelo' })
    expect(JSON.stringify(payload)).not.toContain('Secret customer')
    expect(JSON.stringify(payload)).not.toContain('1234')
    const restarted = setup(state.db)
    await restarted.cycle()
    expect(restarted.sender).not.toHaveBeenCalled()
  })
  it('excluye al actor y mantiene la lectura separada de la resolución', async () => {
    vi.useFakeTimers()
    const state = setup()
    await state.subscribe()
    await state.worker.changed()
    state.db.rows.order[0].status = 'presupuesto'
    await state.worker.changed(user.id)
    expect(state.db.rows.pushDelivery).toHaveLength(0)
    state.db.rows.order[0].price = 50
    await state.worker.changed('technician')
    const task = state.db.rows.receptionTask.find(task => task.active)
    await state.db.receptionTaskRead.create({ data: { taskId: task.id, userId: user.id } })
    await state.cycle()
    expect(state.sender).not.toHaveBeenCalled()
    expect(task.active).toBe(true)
  })
  it('reintenta errores de Internet y descarta pendientes resueltos antes del envío', async () => {
    vi.useFakeTimers()
    const state = setup()
    await state.subscribe()
    await state.worker.changed()
    state.db.rows.order[0].status = 'presupuesto'
    await state.worker.changed('technician')
    state.sender.mockRejectedValueOnce(new Error('offline'))
    await state.cycle()
    expect(state.db.rows.pushDelivery[0]).toMatchObject({ done: false, attempts: 1 })
    await vi.advanceTimersByTimeAsync(15000)
    state.db.rows.order[0].status = 'entregado'
    await state.cycle()
    expect(state.sender).toHaveBeenCalledOnce()
    expect(state.db.rows.pushDelivery[0].done).toBe(true)
  })
  it.each(['role', 'active', 'password'])('revoca la entrega cuando cambia %s del perfil', async field => {
    vi.useFakeTimers()
    const state = setup()
    await state.subscribe()
    await state.worker.changed()
    state.db.rows.order[0].status = 'presupuesto'
    await state.worker.changed('technician')
    state.db.rows.user[0][field] = { role: 'tecnico', active: false, password: 'changed' }[field]
    await state.cycle()
    expect(state.sender).not.toHaveBeenCalled()
    expect(state.db.rows.pushSubscription).toHaveLength(0)
  })
  it('elimina el endpoint que el proveedor informa como vencido', async () => {
    vi.useFakeTimers()
    const state = setup()
    await state.subscribe()
    await state.worker.changed()
    state.db.rows.order[0].status = 'presupuesto'
    await state.worker.changed('technician')
    state.sender.mockRejectedValueOnce(Object.assign(new Error('gone'), { statusCode: 410 }))
    await state.cycle()
    expect(state.db.rows.pushSubscription).toHaveLength(0)
    expect(state.db.rows.pushDelivery[0].done).toBe(true)
  })
  it('no transfiere entregas antiguas al nuevo perfil que usa el mismo dispositivo', async () => {
    const state = setup()
    const old = await state.subscribe()
    await state.db.pushDelivery.create({ data: { subscriptionId: old.id, taskId: 'old-task', done: false } })
    const routes = new Map()
    const app = Object.fromEntries(['get', 'put', 'post', 'delete'].map(method => [method, (path, ...handlers) => routes.set(`${method}:${path}`, handlers.at(-1))]))
    state.worker.register(app)
    const json = vi.fn()
    const next = vi.fn()
    await routes.get('post:/api/reception/push/subscriptions')({ body: subscription, user: { ...user, id: 'new-profile' } }, { json }, next)
    expect(next).not.toHaveBeenCalled()
    expect(json).toHaveBeenCalledWith({ ok: true })
    expect(state.db.rows.pushDelivery).toHaveLength(0)
    expect(state.db.rows.pushSubscription[0]).toMatchObject({ userId: 'new-profile' })
    expect(state.db.rows.pushSubscription[0].id).not.toBe(old.id)
  })
  it('conserva la misma suscripción cuando el mismo perfil reactiva los avisos', async () => {
    const state = setup()
    const old = await state.subscribe()
    const routes = new Map()
    const app = Object.fromEntries(['get', 'put', 'post', 'delete'].map(method => [method, (path, ...handlers) => routes.set(`${method}:${path}`, handlers.at(-1))]))
    state.worker.register(app)
    const next = vi.fn()
    await routes.get('post:/api/reception/push/subscriptions')({ body: subscription, user }, { json: vi.fn() }, next)
    expect(next).not.toHaveBeenCalled()
    expect(state.db.rows.pushSubscription).toHaveLength(1)
    expect(state.db.rows.pushSubscription[0].id).toBe(old.id)
  })
})
