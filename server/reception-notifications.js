import { createECDH, randomUUID } from 'node:crypto'
import * as webPush from 'web-push'
import { receptionTasks } from '../shared/reception-tasks.js'
import { usesDefaultPassword } from './security.js'

const VAPID_KEY = 'reception-push-vapid'
const BASELINE_KEY = 'reception-notifications-initialized'
const receptionRole = user => user?.active && ['admin', 'recepcion'].includes(user.role)
const providerHosts = new Set(['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'])

export function validPushSubscription(value) {
  if (!value || typeof value.endpoint !== 'string' || value.endpoint.length > 2048) return false
  try {
    const url = new URL(value.endpoint)
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash ||
      !(providerHosts.has(url.hostname) || /^[a-z0-9-]+\.notify\.windows\.com$/.test(url.hostname))) return false
    const { auth, p256dh } = value.keys || {}
    if (typeof auth !== 'string' || !/^[\w-]{22}$/.test(auth) || Buffer.from(auth, 'base64url').length !== 16) return false
    if (typeof p256dh !== 'string' || !/^[\w-]{87}$/.test(p256dh)) return false
    const key = Buffer.from(p256dh, 'base64url')
    if (key.length !== 65 || key[0] !== 4) return false
    createECDH('prime256v1').setPublicKey(key)
    return true
  } catch { return false }
}

export function validVapidKeys(keys) {
  try {
    if (!/^[\w-]{43}$/.test(keys?.privateKey) || !/^[\w-]{87}$/.test(keys?.publicKey)) return false
    const ecdh = createECDH('prime256v1')
    ecdh.setPrivateKey(Buffer.from(keys.privateKey, 'base64url'))
    return ecdh.getPublicKey().toString('base64url') === keys.publicKey
  } catch { return false }
}

export function createReceptionNotifications({ prisma, auth, receptionOnly, notifyChange, sessionVersion, secret, logError = console.error, isPaused = () => false, sender = webPush.sendNotification.bind(webPush) }) {
  let chain = Promise.resolve()
  let timer
  let stopping = false
  const serialized = work => {
    const result = chain.then(work)
    chain = result.catch(error => logError('reception-notifications', error))
    return result
  }
  async function keys() {
    const saved = await prisma.config.findUnique({ where: { key: VAPID_KEY } })
    const value = saved?.value || (await prisma.config.upsert({ where: { key: VAPID_KEY }, update: {}, create: { key: VAPID_KEY, value: webPush.generateVAPIDKeys() } })).value
    if (!validVapidKeys(value)) throw new Error('Las claves de notificaciones guardadas no son válidas.')
    return value
  }
  async function reconcile(actorId) {
    if (isPaused()) return
    await prisma.$transaction(async db => {
      const baseline = await db.config.findUnique({ where: { key: BASELINE_KEY } })
      const orders = await db.order.findMany({ where: { deletedAt: null, status: { not: 'entregado' } }, include: { spareParts: { orderBy: { at: 'asc' } } } })
      const previous = await db.receptionTask.findMany({ where: { active: true } })
      const previousByKind = new Map(previous.map(task => [JSON.stringify([task.orderId, task.kind]), task]))
      const subscriptions = baseline ? await db.pushSubscription.findMany({ where: actorId ? { userId: { not: actorId } } : {} }) : []
      const keep = []
      for (const task of orders.flatMap(receptionTasks)) {
        const existing = previousByKind.get(JSON.stringify([task.orderId, task.kind]))
        if (existing?.revision === task.revision) { keep.push(existing.id); continue }
        const created = await db.receptionTask.create({ data: { id: randomUUID(), ...task, active: true } })
        keep.push(created.id)
        if (subscriptions.length) await db.pushDelivery.createMany({ data: subscriptions.map(subscription => ({ taskId: created.id, subscriptionId: subscription.id, attempts: 0, nextAttemptAt: new Date(), done: false })), skipDuplicates: true })
      }
      await db.receptionTask.updateMany({ where: { active: true, id: { notIn: keep } }, data: { active: false } })
      if (!baseline) await db.config.upsert({ where: { key: BASELINE_KEY }, create: { key: BASELINE_KEY, value: { at: new Date().toISOString() } }, update: {} })
    }, { timeout: 30000 })
  }
  async function drain() {
    if (isPaused() || stopping) return
    const deliveries = await prisma.pushDelivery.findMany({ where: { done: false, nextAttemptAt: { lte: new Date() } }, take: 50, orderBy: { nextAttemptAt: 'asc' } })
    let vapid
    for (const delivery of deliveries) {
      if (isPaused() || stopping) break
      const task = await prisma.receptionTask.findUnique({ where: { id: delivery.taskId } })
      const subscription = await prisma.pushSubscription.findUnique({ where: { id: delivery.subscriptionId } })
      const user = subscription && await prisma.user.findUnique({ where: { id: subscription.userId } })
      const read = task && user && await prisma.receptionTaskRead.findUnique({ where: { taskId_userId: { taskId: task.id, userId: user.id } } })
      if (!task?.active || !subscription || !receptionRole(user) || usesDefaultPassword(user) || subscription.authVersion !== sessionVersion(user, secret) || read || !validPushSubscription(subscription.subscription)) {
        await prisma.pushDelivery.update({ where: { id: delivery.id }, data: { done: true } })
        if (subscription && (!receptionRole(user) || subscription.authVersion !== sessionVersion(user, secret) || !validPushSubscription(subscription.subscription))) await prisma.pushSubscription.deleteMany({ where: { id: subscription.id } })
        continue
      }
      const order = await prisma.order.findUnique({ where: { id: task.orderId }, include: { spareParts: { orderBy: { at: 'asc' } } } })
      if (!receptionTasks(order).some(current => current.kind === task.kind && current.revision === task.revision)) {
        await prisma.pushDelivery.update({ where: { id: delivery.id }, data: { done: true } })
        continue
      }
      try {
        vapid ||= await keys()
        await sender(subscription.subscription, JSON.stringify({ title: `${order.orderNumber} · ${task.title}`, body: [order.brand, order.model].filter(Boolean).join(' '), taskId: task.id, orderId: task.orderId, recipientId: user.id }), { vapidDetails: { subject: 'mailto:administracion@service-center.local', ...vapid }, TTL: 3600, timeout: 10000 })
        await prisma.pushDelivery.update({ where: { id: delivery.id }, data: { done: true, attempts: { increment: 1 } } })
      } catch (error) {
        const permanent = [400, 401, 403, 404, 410].includes(error.statusCode)
        if ([404, 410].includes(error.statusCode)) await prisma.pushSubscription.deleteMany({ where: { id: subscription.id } })
        await prisma.pushDelivery.updateMany({ where: { id: delivery.id }, data: { done: permanent, attempts: { increment: 1 }, nextAttemptAt: new Date(Date.now() + Math.min(3600000, 15000 * 2 ** Math.min(delivery.attempts, 8))) } })
        if (!permanent) logError('reception-push', new Error(`No se pudo enviar una notificación (${error.statusCode || 'red'}).`))
      }
    }
  }
  const route = handler => async (req, res, next) => { try { await handler(req, res) } catch (error) { next(error) } }
  function register(app) {
    app.get('/api/reception/tasks', auth, receptionOnly, route(async (req, res) => {
      await serialized(() => reconcile())
      const tasks = await prisma.receptionTask.findMany({ where: { active: true }, orderBy: { createdAt: 'desc' } })
      const reads = await prisma.receptionTaskRead.findMany({ where: { userId: req.user.id, taskId: { in: tasks.map(task => task.id) } } })
      const orders = await prisma.order.findMany({ where: { id: { in: tasks.map(task => task.orderId) } }, select: { id: true, orderNumber: true, brand: true, model: true } })
      const readIds = new Set(reads.map(read => read.taskId))
      const orderById = new Map(orders.map(order => [order.id, order]))
      res.json({ tasks: tasks.map(task => ({ id: task.id, orderId: task.orderId, kind: task.kind, title: task.title, createdAt: task.createdAt, read: readIds.has(task.id), order: orderById.get(task.orderId) })) })
    }))
    app.put('/api/reception/tasks/:id/read', auth, receptionOnly, route(async (req, res) => {
      const task = await prisma.receptionTask.findUnique({ where: { id: req.params.id } })
      if (!task?.active) return res.status(404).json({ error: 'La tarea ya no está pendiente.' })
      await prisma.receptionTaskRead.upsert({ where: { taskId_userId: { taskId: task.id, userId: req.user.id } }, create: { taskId: task.id, userId: req.user.id }, update: { readAt: new Date() } })
      notifyChange?.()
      res.json({ ok: true })
    }))
    app.get('/api/reception/push/key', auth, receptionOnly, route(async (_req, res) => res.json({ publicKey: (await keys()).publicKey })))
    app.post('/api/reception/push/subscriptions', auth, receptionOnly, route(async (req, res) => {
      if (!validPushSubscription(req.body)) return res.status(400).json({ error: 'La suscripción de notificaciones no es válida.' })
      const subscription = { endpoint: req.body.endpoint, keys: { auth: req.body.keys.auth, p256dh: req.body.keys.p256dh } }
      // One browser endpoint has exactly one current profile owner.
      const authVersion = sessionVersion(req.user, secret)
      await serialized(() => prisma.$transaction(async db => {
        const previous = await db.pushSubscription.findUnique({ where: { endpoint: subscription.endpoint } })
        if (previous && (previous.userId !== req.user.id || previous.authVersion !== authVersion)) {
          // Old deliveries must not transfer to the next profile sharing this device.
          await db.pushDelivery.deleteMany({ where: { subscriptionId: previous.id } })
          await db.pushSubscription.deleteMany({ where: { id: previous.id } })
        }
        await db.pushSubscription.upsert({ where: { endpoint: subscription.endpoint }, create: { endpoint: subscription.endpoint, userId: req.user.id, authVersion, subscription }, update: { userId: req.user.id, authVersion, subscription } })
      }))
      res.json({ ok: true })
    }))
    app.delete('/api/reception/push/subscriptions', auth, route(async (req, res) => {
      if (typeof req.body?.endpoint !== 'string') return res.status(400).json({ error: 'Falta la suscripción.' })
      await prisma.pushSubscription.deleteMany({ where: { endpoint: req.body.endpoint, userId: req.user.id } })
      res.json({ ok: true })
    }))
  }
  return {
    register,
    changed: actorId => serialized(() => reconcile(actorId)),
    start() {
      if (timer) return
      stopping = false
      void serialized(async () => { await reconcile(); await drain() }).catch(() => {})
      timer = setInterval(() => { void serialized(async () => { await reconcile(); await drain() }).catch(() => {}) }, 15000)
      timer.unref?.()
    },
    async stop() { stopping = true; clearInterval(timer); timer = undefined; await chain },
  }
}
