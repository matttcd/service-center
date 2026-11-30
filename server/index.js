import { intakeError, legacyMetadataError, repairKey, uniqueRepairs, normalizeRepairs } from '../shared/intake.js'
import { normalizeDni } from '../shared/identifiers.js'
import { cleanTerm, MAX_TERMS_CHARS, termsLength } from '../shared/terms.js'
// ============================================
// Servidor Express · El Gringo Celulares API
// Servidor de la API REST del servicio técnico
// Persistencia: PostgreSQL vía Prisma
// ============================================
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import './env.js'

import fs from 'node:fs'
import net from 'node:net'
import { AsyncLocalStorage } from 'node:async_hooks'

const __file = fileURLToPath(import.meta.url)

import express from 'express'
import cors from 'cors'
import jwt from 'jsonwebtoken'
import bcrypt from 'bcryptjs'

import { prisma, onDataChange, notifyChange } from './db.js'

import { todayISO, titleCase, uid, addDays, daysBetween, toISODate, sentenceCase, normalizeList } from './helpers.js'
import { listPrinters, printPdf, getPrintConfig } from './printing.js'
import { registerPrintRoutes, sendLabel } from './print-routes.js'
import { publicUser, usesDefaultPassword, isValidBackupName, createLoginLimiter, sessionVersion, passwordError } from './security.js'
import { ORDER_STATUSES, allowedTransitions } from '../shared/fsm.js'
import { buildOrderHtml } from './pdf/orderTemplate.js'
import { buildPickupHtml } from './pdf/pickupTemplate.js'
import { htmlToPdf } from './pdf/puppeteerPdf.js'
import { seedIfEmpty, DEFAULT_LISTS } from './seed.js'
import { backupKey } from './backup-crypto.js'
import { BACKUP_DIR, BACKUP_ENCRYPTION_KEY, createBackup, listBackups, restoreBackup, scheduleBackups, getBackupStatus, isRestoring } from './backups.js'
import { money, unlockPattern, quoteVersionError } from './validation.js'
import { registerTrashRoutes } from './trash.js'
import { businessDate } from '../shared/dates.js'
import { orderRequest, previousOrderRequest } from './order-request.js'
import { logError } from './logging.js'
import { customerData, publicCustomer, CUSTOMER_FIELDS } from './customer-data.js'
import { getBackupDestination, browseBackupFolders, prepareBackupDestination } from './backup-destination.js'
import { registerOrderPhotoRoutes } from './order-photos.js'
import { planExternalReturn } from './external-return.js'
import { BUDGET_DESTINATIONS, budgetVersion, externalReturnVersion, isExternalDispatchPending, isExternalAway } from '../shared/order-workspace.js'
import { orderListQuery } from './order-list.js'
import { createPartsService } from './parts.js'
import { PART_TYPES, hasPendingParts } from '../shared/parts.js'
import { createReceptionNotifications } from './reception-notifications.js'





const __dirname = path.dirname(fileURLToPath(import.meta.url))
const app = express()
let maintenanceMode = false
let activeMutations = 0
let notificationsStarted = false
const requestContext = new AsyncLocalStorage()
export { app }
const PORT = process.env.PORT || 4000

// El secreto JWT no debe quedar hardcodeado en producción: se exige por env.
const NODE_ENV = process.env.NODE_ENV || 'development'
const JWT_SECRET = process.env.JWT_SECRET || (NODE_ENV === 'production' ? null : 'service-local-secret-2026')
if (!JWT_SECRET) {
  console.error('Falta la variable de entorno JWT_SECRET. Definila antes de iniciar el servidor.')
  process.exit(1)
}
if (NODE_ENV === 'production' && JWT_SECRET.length < 32) throw new Error('JWT_SECRET debe tener al menos 32 caracteres.')

const signSession = (user, mustChangePassword = false) => jwt.sign({
  id: user.id, version: sessionVersion(user, JWT_SECRET), mustChangePassword,
}, JWT_SECRET, { expiresIn: '12h', algorithm: 'HS256' })

// Límite de intentos de login por IP+cuenta (anti fuerza bruta).
const loginLimiter = createLoginLimiter({
  maxAttempts: Number(process.env.MAX_LOGIN_ATTEMPTS || 5),
  windowMs: 15 * 60 * 1000,
})
const checkLoginLimit = (key) => loginLimiter.check(key)
const noteLoginFailure = (key) => loginLimiter.note(key)

// Evita que un error de un handler async deje la request colgada (Express 4 no
// captura promesas rechazadas): todo rechazo va al middleware de errores.
// No envuelve los handlers de error (4 argumentos) para no alterar su firma.
const asyncWrap = (fn) => (req, res, next) => {
  try {
    const result = fn(req, res, next)
    if (result && typeof result.then === 'function') {
      const mutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)
      if (mutation) activeMutations++
      result.then(() => { if (mutation) activeMutations-- }, (error) => { if (mutation) activeMutations--; next(error) })
    }
  } catch (err) {
    next(err)
  }
}
for (const method of ['get', 'post', 'put', 'delete', 'patch', 'use']) {
  const original = app[method].bind(app)
  app[method] = (...args) => original(...args.map((a) => (typeof a === 'function' && a.length <= 3 ? asyncWrap(a) : a)))
}

// Detrás de nginx (contenedor), la IP real llega en X-Forwarded-For.
app.set('trust proxy', 1)

app.disable('x-powered-by')
app.use(cors({ origin: false }))
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  if (NODE_ENV === 'production') {
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'")
  }
  if (req.path.startsWith('/api')) res.setHeader('Cache-Control', 'no-store')
  next()
})
app.use(express.json({ limit: '1mb' }))
app.use((_req, _res, next) => requestContext.run({}, next))
app.use('/api', (req, res, next) => {
  if ((maintenanceMode || isRestoring()) && req.path !== '/health') return res.status(503).json({ error: 'El sistema está en mantenimiento. Esperá unos segundos y volvé a intentar.', code: 'MAINTENANCE' })
  next()
})

// Inicializa la base: si está vacía, aplica el seed (admin + catálogo).
app.get('/api/health', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`
    res.json({ status: 'ok', verification: process.env.VERIFICATION_INSTANCE || undefined, instance: process.env.INSTANCE_ID || undefined, version: process.env.APP_VERSION || undefined })
  } catch {
    res.status(503).json({ status: 'unavailable' })
  }
})

// Helper: aplica una mutación y notifica a los clientes SSE.
// mutateFn recibe el cliente de Prisma/transacción a usar.
async function commit(mutateFn, { useTransaction = false, actorId = requestContext.getStore()?.actorId } = {}) {
  const result = useTransaction
    ? await prisma.$transaction((tx) => mutateFn(tx))
    : await mutateFn(prisma)
  if (notificationsStarted) void notifications.changed(actorId).catch(() => {})
  notifyChange()
  return result
}

// En transacciones, una auditoría fallida revierte también el cambio de negocio.
// Fuera de ellas, no se informa como fallida una operación ya persistida.
async function audit(action, table, recordId, userId, details, client = prisma) {
  try {
    await client.auditLog.create({
      data: { action, table, recordId, userId, details, timestamp: new Date() },
    })
  } catch (e) {
    if (client !== prisma) throw e
    logError('No se pudo registrar la auditoría:', e)
  }
}

// Campos seguros de un usuario para incrustar en respuestas (nunca el hash).
const userRef = { select: { id: true, name: true, role: true, active: true } }

// Mapea filas de la relación history/notes a los campos anidados que espera el front con JOINs directos.
const orderInclude = {
  customer: true,
  assigned: userRef,
  received: userRef,
  repaired: userRef,
  delivered: userRef,
  notifiedUser: userRef,
  confirmedUser: userRef,
  history: { orderBy: { at: 'asc' }, include: { user: userRef } },
  notes: { orderBy: { at: 'asc' } },
  spareParts: { orderBy: { at: 'asc' }, include: { movements: { orderBy: { at: 'asc' } } } },
  _count: { select: { photos: true } },
}

// Adjunta a una orden datos legibles: cliente, responsables y estado (optimizado en memoria).
async function decorateOrder(order) {
  if (!order) return null
  let customerName = order.customer?.fullName
  let assignedToName = order.assigned?.name ?? null
  let receivedByName = order.received?.name ?? null
  let repairedByName = order.repaired?.name ?? null
  let deliveredByName = order.delivered?.name ?? null
  let notifiedByName = order.notifiedUser?.name ?? null
  let confirmedByName = order.confirmedUser?.name ?? null

  // Fallback si la orden vino sin includes (ej. en tests)
  if (!customerName && order.customerId) {
    const customer = await prisma.customer.findUnique({ where: { id: order.customerId } })
    customerName = customer ? customer.fullName : '(cliente eliminado)'
  } else if (!customerName) {
    customerName = '(cliente eliminado)'
  }

  const history = (order.history || []).map((h) => ({
    ...h,
    at: h.at instanceof Date ? h.at.toISOString() : h.at,
    byName: h.user?.name || h.byName || '—',
  }))

  return {
    ...order,
    photoCount: order._count?.photos ?? 0,
    customer: publicCustomer(order.customer),
    id: order.id,
    customerName,
    assignedToName: order.assignedTo ? (assignedToName || '—') : null,
    receivedByName: receivedByName || '—',
    repairedByName: order.repairedBy ? (repairedByName || '—') : null,
    deliveredByName: order.deliveredBy ? (deliveredByName || '—') : null,
    notifiedByName: order.notifiedBy ? (notifiedByName || '—') : null,
    confirmedByName: order.confirmedBy ? (confirmedByName || '—') : null,
    history,
    rejectedByName: order.rejectedBy ? history.find((entry) => entry.by === order.rejectedBy)?.byName || '—' : null,
    notesLog: order.notes || [],
    sparePartsLog: order.spareParts || [],
  }
}

function pad4(n) {
  return String(n).padStart(4, '0')
}

function formatDateLabel(iso) {
  const [y, m, d] = String(iso).split('-')
  return `${d}/${m}/${y}`
}

// ---------- Autenticación ----------
app.get('/api/auth/profiles', async (req, res) => {
  try {
    const users = await prisma.user.findMany({ where: { active: true } })
    const profiles = users
      .map((u) => ({ id: u.id, name: u.name, role: u.role }))
      .sort((a, b) => a.name.localeCompare(b.name))
    res.json({ profiles })
  } catch {
    res.status(500).json({ error: 'Error del servidor.' })
  }
})

app.post('/api/auth/login', async (req, res) => {
  const { password, profileId } = req.body || {}
  if (typeof profileId !== 'string' || !profileId || profileId.length > 128 || typeof password !== 'string' || password.length > 1024) {
    return res.status(400).json({ error: 'Credenciales inválidas.' })
  }
  let user = null
  try {
    user = await prisma.user.findUnique({ where: { id: profileId } })
  } catch {
    return res.status(503).json({ error: 'La base de datos no está disponible. Intentá nuevamente en unos segundos.', code: 'DATABASE_UNAVAILABLE' })
  }
  const rateKey = `${req.ip}:${user?.id || profileId}`
  if (checkLoginLimit(rateKey)) {
    return res.status(429).json({ error: 'Demasiados intentos fallidos. Probá de nuevo en unos minutos.' })
  }
  if (!user || !await bcrypt.compare(String(password || ''), user.password)) {
    noteLoginFailure(rateKey)
    return res.status(401).json({ error: 'Credenciales inválidas.' })
  }
  if (!user.active) {
    noteLoginFailure(rateKey)
    return res.status(403).json({ error: 'Usuario desactivado. Contactá al administrador.' })
  }
  loginLimiter.reset(rateKey)
  const mustChangePassword = usesDefaultPassword(user)
  const token = signSession(user, mustChangePassword)
  return res.json({ token, user: { ...publicUser(user), mustChangePassword } })
})

app.post('/api/auth/change-password', auth, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {}
  const user = await prisma.user.findUnique({ where: { id: req.user.id } })
  if (!user) return res.status(401).json({ error: 'No autorizado.' })
  if (!await bcrypt.compare(String(currentPassword || ''), user.password)) {
    return res.status(400).json({ error: 'La contraseña actual es incorrecta.' })
  }
  const validation = passwordError(newPassword)
  if (validation) return res.status(400).json({ error: validation })
  const hash = await bcrypt.hash(newPassword, 12)
  try {
    await commit(async () => {
      await prisma.user.update({ where: { id: req.user.id }, data: { password: hash } })
      await audit('password_change', 'users', req.user.id, req.user.id, `Cambio de contraseña (${req.user.name})`)
    })
    res.json({ ok: true, token: signSession({ ...user, password: hash }) })
  } catch {
    res.status(500).json({ error: 'Error al cambiar la contraseña.' })
  }
})

async function auth(req, res, next) {
  const header = req.headers.authorization || ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : null
  if (!token) return res.status(401).json({ error: 'No autorizado.' })
  let payload
  try { payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }) }
  catch { return res.status(401).json({ error: 'Sesión expirada.' }) }
  try {
    req.user = await prisma.user.findUnique({ where: { id: payload.id } })
    if (!req.user?.active || payload.version !== sessionVersion(req.user, JWT_SECRET)) {
      return res.status(401).json({ error: 'La sesión ya no es válida. Ingresá nuevamente.' })
    }
    if (payload.mustChangePassword && req.path !== '/api/auth/change-password') {
      return res.status(403).json({ error: 'Cambiá la contraseña inicial para continuar.', code: 'PASSWORD_CHANGE_REQUIRED' })
    }
    const context = requestContext.getStore()
    if (context) context.actorId = req.user.id
    next()
  } catch {
    return res.status(503).json({ error: 'La base de datos no está disponible. Intentá nuevamente en unos segundos.' })
  }
}

function adminOnly(req, res, next) {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Acceso restringido al administrador.' })
  }
  next()
}

function receptionOnly(req, res, next) {
  if (!['recepcion', 'admin'].includes(req.user.role)) return res.status(403).json({ error: 'Solo recepción o administración pueden imprimir comprobantes y etiquetas.' })
  next()
}

const notifications = createReceptionNotifications({ prisma, auth, receptionOnly, notifyChange, sessionVersion, secret: JWT_SECRET, logError, isPaused: () => maintenanceMode || isRestoring() })
notifications.register(app)
const partsService = createPartsService({ prisma, commit, audit, orderInclude, decorateOrder })
partsService.register(app, auth)

// ---------- Tiempo real: canal de eventos (SSE) ----------
const eventClients = new Set()

function broadcast(type, data = {}) {
  const payload = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`
  for (const res of eventClients) {
    try {
      res.write(payload)
    } catch {
      eventClients.delete(res)
    }
  }
}

onDataChange(() => broadcast('data-changed'))

app.get('/api/events', async (req, res) => {
  const token = req.query.token
  if (!token) return res.status(401).json({ error: 'No autorizado.' })
  let user = null
  try {
    const payload = jwt.verify(String(token), JWT_SECRET, { algorithms: ['HS256'] })
    user = await prisma.user.findUnique({ where: { id: payload.id } })
    if (user && (payload.version !== sessionVersion(user, JWT_SECRET) || payload.mustChangePassword)) user = null
  } catch {
    user = null
  }
  if (!user || !user.active) return res.status(401).json({ error: 'No autorizado.' })

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  res.write('event: connected\ndata: {"ok":true}\n\n')

  eventClients.add(res)

  const heartbeat = setInterval(() => {
    try {
      res.write(': ping\n\n')
    } catch {
      clearInterval(heartbeat)
    }
  }, 25000)

  req.on('close', () => {
    clearInterval(heartbeat)
    eventClients.delete(res)
  })
})

// ---------- Bootstrap ----------
app.get('/api/bootstrap', auth, async (req, res) => {
  try {
    const isTech = req.user.role === 'tecnico'
    const activeWhere = {
      deletedAt: null,
      status: { not: 'entregado' },
      ...(isTech
        ? {
            isSimpleService: false,
            NOT: [
              { status: 'en_tercero' },
              { status: 'devuelto_externo' },
              { isExternal: true, status: 'recibido' },
              { status: 'presupuesto', budgetDestination: { not: 'taller' } },
            ],
          }
        : {}),
    }

    const [customers, activeOrders, totalCount, deliveredCount, catalog, users, config] = await Promise.all([
      prisma.customer.findMany({ where: { deletedAt: null } }),
      prisma.order.findMany({
        where: activeWhere,
        include: orderInclude,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.order.count({ where: { deletedAt: null } }),
      prisma.order.count({ where: { deletedAt: null, status: 'entregado' } }),
      loadCatalog(),
      prisma.user.findMany(),
      loadConfigValue('main'),
    ])

    const decorated = []
    for (const o of activeOrders) decorated.push(await decorateOrder(o))
    const technicians = users.filter((u) => u.active && u.role === 'tecnico')

    return res.json({
      user: publicUser(req.user),
      customers: customers.map(publicCustomer),
      orders: decorated,
      ordersTotals: {
        total: totalCount,
        active: activeOrders.length,
        delivered: deliveredCount,
      },
      catalog,
      users: req.user.role === 'admin' ? users.map(publicUser) : [],
      technicians: technicians.map(publicUser),
      config: {
        revisionFee: config?.revisionFee ?? 0,
        ...(req.user.role === 'admin' ? { whatsapp: { ...(config?.whatsapp || {}), apiToken: undefined } } : {}),
      },
    })
  } catch (e) {
    logError('Error en bootstrap:', e)
    if (['P1001', 'P1002', 'P1017', 'P2024'].includes(e.code)) {
      return res.status(503).json({ error: 'La conexión con la base de datos se interrumpió. Intentá nuevamente en unos segundos.', code: 'DATABASE_UNAVAILABLE' })
    }
    res.status(500).json({ error: 'Error del servidor.' })
  }
})

// ---------- Catálogo de marcas y modelos ----------
// deviceType opcional: si viene, filtra marcas y modelos a ese tipo de dispositivo.
async function loadCatalog(deviceType) {
  const type = deviceType && deviceType !== 'Otro' ? String(deviceType).trim() : null
  const [brands, models, accessories, conditions, fixes, config, usage] = await Promise.all([
    type ? prisma.catalogModel.findMany({ where: { deviceType: type }, distinct: ['brand'] })
           .then((rows) => prisma.catalogBrand.findMany({ where: { name: { in: rows.map((r) => r.brand) } } }))
         : prisma.catalogBrand.findMany(),
    type ? prisma.catalogModel.findMany({ where: { deviceType: type } })
         : prisma.catalogModel.findMany(),
    prisma.catalogAccessory.findMany(),
    prisma.catalogCondition.findMany(),
    prisma.catalogFix.findMany(),
    loadConfigValue('main'),
    prisma.order.groupBy({ by: ['brand', 'model', 'deviceType'], where: { deletedAt: null, ...(type ? { deviceType: type } : {}) }, _count: { _all: true } }),
  ])
  const brandUsage = new Map(), modelUsage = new Map()
  for (const row of usage) {
    brandUsage.set(row.brand, (brandUsage.get(row.brand) || 0) + row._count._all)
    modelUsage.set(JSON.stringify([row.brand, row.model, row.deviceType]), row._count._all)
  }
  const terms = config?.terms ? config.terms : DEFAULT_LISTS.terms
  const externalTechnicians = config?.externalTechnicians ?? DEFAULT_LISTS.externalTechnicians
  return {
    brands: brands.map(brand => ({ ...brand, usage: brandUsage.get(brand.name) || 0 })).sort((a, b) => b.usage - a.usage || a.name.localeCompare(b.name)),
    models: models.map(model => ({ ...model, usage: modelUsage.get(JSON.stringify([model.brand, model.name, model.deviceType])) || 0 })).sort((a, b) => b.usage - a.usage || a.name.localeCompare(b.name)),
    accessories: accessories.map((a) => a.name),
    conditions: [...new Set(conditions.map((c) => sentenceCase(c.name)))],
    fixes: uniqueRepairs([...fixes].sort((a, b) => b.usage - a.usage || a.name.localeCompare(b.name)).map((f) => f.name)),
    parts: config?.parts || PART_TYPES,
    terms,
    externalTechnicians,
  }
}

app.get('/api/catalog', auth, async (req, res) => {
  try {
    const catalog = await loadCatalog(req.query.deviceType)
    res.json({ brands: catalog.brands, models: catalog.models })
  } catch (e) {
    logError('Error en /api/catalog:', e)
    res.status(500).json({ error: 'Error del servidor.' })
  }
})

app.post('/api/catalog/brands', auth, async (req, res) => {
  const name = titleCase(String(req.body?.name || '').trim())
  if (!name) return res.status(400).json({ error: 'El nombre de la marca es obligatorio.' })
  try {
    const brand = await commit(() => prisma.catalogBrand.upsert({
      where: { name },
      update: {},
      create: { name },
    }))
    res.json({ ok: true, brand })
  } catch {
    res.status(500).json({ error: 'Error al crear la marca.' })
  }
})

app.post('/api/catalog/models', auth, async (req, res) => {
  const brand = titleCase(String(req.body?.brand || '').trim())
  const name = titleCase(String(req.body?.name || '').trim())
  const deviceType = String(req.body?.deviceType || 'Celular').trim()
  if (!brand || !name) return res.status(400).json({ error: 'La marca y el modelo son obligatorios.' })
  try {
    const model = await commit(async () => {
      await prisma.catalogBrand.upsert({ where: { name: brand }, update: {}, create: { name: brand } })
      return prisma.catalogModel.upsert({
        where: { brand_name_deviceType: { brand, name, deviceType } },
        update: { deviceType },
        create: { brand, name, deviceType },
      })
    })
    res.json({ ok: true, model })
  } catch {
    res.status(500).json({ error: 'Error al crear el modelo.' })
  }
})

app.post('/api/catalog/models/bulk', auth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Solo los administradores pueden importar modelos.' })
  const items = req.body?.models
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Se esperaba un array "models" con al menos un elemento.' })
  }
  if (items.length > 5000) {
    return res.status(400).json({ error: 'Máximo 5000 modelos por importación.' })
  }
  try {
    const result = await commit(async () => {
      let created = 0
      let skipped = 0
      for (const item of items) {
        const brand = titleCase(String(item?.brand || '').trim())
        const name = titleCase(String(item?.name || '').trim())
        const deviceType = String(item?.deviceType || 'Celular').trim()
        if (!brand || !name) { skipped++; continue }
        await prisma.catalogBrand.upsert({ where: { name: brand }, update: {}, create: { name: brand } })
        const exists = await prisma.catalogModel.findUnique({ where: { brand_name_deviceType: { brand, name, deviceType } } })
        if (exists) { skipped++; continue }
        await prisma.catalogModel.create({ data: { brand, name, deviceType } })
        created++
      }
      const total = await prisma.catalogModel.count()
      return { created, skipped, total }
    })
    res.json({ ok: true, ...result })
  } catch {
    res.status(500).json({ error: 'Error al importar modelos.' })
  }
})

async function loadConfigValue(key, client = prisma) {
  const row = await client.config.findUnique({ where: { key } })
  return row ? row.value : null
}

app.get('/api/catalog/lists', auth, async (req, res) => {
  const catalog = await loadCatalog()
  res.json({
    accessories: catalog.accessories,
    conditions: catalog.conditions,
    fixes: catalog.fixes,
    parts: catalog.parts,
    terms: catalog.terms,
    externalTechnicians: catalog.externalTechnicians,
  })
})

app.put('/api/catalog/lists', auth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Solo los administradores pueden editar las listas.' })
  const body = req.body || {}
  const normalize = (v, format = titleCase) =>
    Array.isArray(v)
      ? [...new Set(v.map((s) => format(String(s).trim())).filter(Boolean))]
      : undefined
  const normalizeTerms = (v) =>
    Array.isArray(v)
      ? v.map((s) => cleanTerm(String(s))).filter((term) => termsLength([term]) > 0)
      : undefined
  const accessories = normalize(body.accessories)
  const conditions = normalize(body.conditions, sentenceCase)
  const fixes = Array.isArray(body.fixes) ? uniqueRepairs(normalize(body.fixes)) : undefined
  const parts = Array.isArray(body.parts) ? uniqueRepairs(normalize(body.parts)) : undefined
  const terms = normalizeTerms(body.terms)
  const externalTechnicians = Array.isArray(body.externalTechnicians)
    ? body.externalTechnicians.map((s) => titleCase(String(s).trim())).filter(Boolean)
    : undefined
  if (accessories === undefined && conditions === undefined && fixes === undefined && parts === undefined && terms === undefined && externalTechnicians === undefined) {
    return res.status(400).json({ error: 'No se envió ninguna lista para actualizar.' })
  }
  if (terms !== undefined && termsLength(terms) > MAX_TERMS_CHARS) {
    return res.status(400).json({ error: `Los términos no pueden superar ${MAX_TERMS_CHARS} caracteres en total.` })
  }
  try {
    await commit(async (db) => {
      if (parts !== undefined) {
        if (parts.length > 100 || parts.some(name => name.length > 100)) throw Object.assign(new Error('Lista de repuestos inválida.'), { status: 400 })
        const current = (await loadConfigValue('main', db)) || {}
        await upsertConfig('main', { ...current, parts }, db)
      }
      if (accessories !== undefined) {
        await db.catalogAccessory.deleteMany()
        await db.catalogAccessory.createMany({ data: accessories.map((name) => ({ name })) })
      }
      if (conditions !== undefined) {
        await db.catalogCondition.deleteMany()
        await db.catalogCondition.createMany({ data: conditions.map((name) => ({ name })) })
      }
      if (fixes !== undefined) {
        await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('catalog-fixes'))::text`
        await db.catalogFix.deleteMany()
        await db.catalogFix.createMany({ data: fixes.map((name) => ({ name })) })
      }
      if (terms !== undefined) {
        const current = (await loadConfigValue('main', db)) || {}
        await upsertConfig('main', { ...current, terms }, db)
      }
      if (externalTechnicians !== undefined) {
        const current = (await loadConfigValue('main', db)) || {}
        await upsertConfig('main', { ...current, externalTechnicians }, db)
      }
    }, { useTransaction: true })
    res.json({ ok: true })
  } catch {
    res.status(500).json({ error: 'No se pudo guardar las listas.' })
  }
})

async function upsertConfig(key, value, client = prisma) {
  return client.config.upsert({ where: { key }, update: { value }, create: { key, value } })
}

// Cuenta una marca/modelo en el catálogo (y los crea si faltan).
async function bumpCatalog(db, brand, model, deviceType = 'Celular') {
  await db.catalogBrand.upsert({
    where: { name: brand },
    update: { usage: { increment: 1 } },
    create: { name: brand, usage: 1 },
  })
  const existingModel = await db.catalogModel.findUnique({ where: { brand_name_deviceType: { brand, name: model, deviceType } } })
  if (existingModel) {
    await db.catalogModel.update({ where: { id: existingModel.id }, data: { usage: { increment: 1 } } })
  } else {
    await db.catalogModel.create({ data: { brand, name: model, deviceType, usage: 1 } })
  }
}

// Incrementa usage de cada fix en el catálogo.
async function bumpFixUsage(db, fixString) {
  if (!fixString) return
  const names = uniqueRepairs(normalizeRepairs(fixString).split(','))
  // Serializa las altas con las ediciones del catálogo, incluso entre dos PCs.
  await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('catalog-fixes'))::text`
  const existing = await db.catalogFix.findMany({ orderBy: [{ usage: 'desc' }, { name: 'asc' }] })
  for (const name of names) {
    const storedName = existing.find((item) => repairKey(item.name) === repairKey(name))?.name || name
    await db.catalogFix.upsert({
      where: { name: storedName },
      update: { usage: { increment: 1 } },
      create: { name: storedName, usage: 1 },
    })
  }
}

// ---------- Clientes ----------
app.post('/api/customers', auth, async (req, res) => {
  const { fullName, dni } = req.body || {}
  if (typeof fullName !== 'string' || !fullName.trim()) {
    return res.status(400).json({ error: 'El nombre completo es obligatorio.' })
  }
  const dniNorm = normalizeDni(dni)
  if (dniNorm && !/^\d{6,8}$/.test(dniNorm)) {
    return res.status(400).json({ error: 'El DNI debe tener entre 6 y 8 dígitos.' })
  }
  try {
    const result = await commit(async (db) => {
      if (dniNorm) {
        await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'customer-dni:' + dniNorm}))::text`
        const existing = await db.customer.findFirst({ where: { deletedAt: null, dni: dniNorm } })
        if (existing) {
          if (req.body.reuseExisting === true && ['admin', 'recepcion'].includes(req.user.role)) return { id: existing.id, customer: existing, reused: true }
          throw Object.assign(new Error(`Ya existe un cliente con el DNI ${dniNorm}.`), { status: 400 })
        }
      }
      const id = uid()
      const customer = await db.customer.create({
        data: {
          id,
          ...customerData(req.body),
          createdAt: new Date(),
        },
      })
      await audit('create', 'customers', id, req.user.id, `Alta de cliente ${titleCase(fullName)}${dniNorm ? ` (DNI ${dniNorm})` : ''}`, db)
      return { id, customer, reused: false }
    }, { useTransaction: true })
    res.json({ ok: true, ...result, customer: publicCustomer(result.customer) })
  } catch (error) {
    res.status(error.status || 500).json({ error: error.status ? error.message : 'Error al crear el cliente.' })
  }
})

app.put('/api/customers/:id', auth, async (req, res) => {
  const target = await prisma.customer.findUnique({ where: { id: req.params.id } })
  if (!target) return res.status(404).json({ error: 'Cliente no encontrado.' })
  const { fullName, dni } = req.body || {}
  if (typeof fullName !== 'string' || !fullName.trim()) {
    return res.status(400).json({ error: 'El nombre completo es obligatorio.' })
  }
  const dniNorm = normalizeDni(dni)
  if (dniNorm && !/^\d{6,8}$/.test(dniNorm)) {
    return res.status(400).json({ error: 'El DNI debe tener entre 6 y 8 dígitos.' })
  }
  if (dniNorm) {
    const dup = await prisma.customer.findFirst({ where: { deletedAt: null, dni: dniNorm, id: { not: req.params.id } } })
    if (dup) {
      return res.status(400).json({ error: `Ya existe un cliente con el DNI ${dniNorm}.` })
    }
  }
  try {
    await commit(async () => {
      await prisma.customer.update({
        where: { id: req.params.id },
        data: customerData(req.body),
      })
      await audit('update', 'customers', req.params.id, req.user.id, `Edición de cliente ${titleCase(fullName)}`)
    })
    res.json({ ok: true })
  } catch {
    res.status(500).json({ error: 'Error al actualizar el cliente.' })
  }
})

app.delete('/api/customers/:id', auth, adminOnly, async (req, res) => {
  const target = await prisma.customer.findUnique({ where: { id: req.params.id } })
  if (!target) return res.status(404).json({ error: 'Cliente no encontrado.' })
  if (target.deletedAt) return res.status(400).json({ error: 'El cliente ya está eliminado.' })
  try {
    const now = new Date()
    await commit(async (db) => {
      await db.order.updateMany({ where: { customerId: req.params.id, deletedAt: null }, data: { deletedAt: now } })
      await db.customer.update({ where: { id: req.params.id }, data: { deletedAt: now } })
      await audit('delete', 'customers', req.params.id, req.user.id, `Baja de cliente ${target.fullName}`, db)
    }, { useTransaction: true })
    res.json({ ok: true })
  } catch {
    res.status(500).json({ error: 'Error al eliminar el cliente.' })
  }
})

// ---------- Órdenes ----------
app.post('/api/orders', auth, async (req, res) => {
  if (!['recepcion', 'admin'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Solo recepción o administradores pueden crear órdenes.' })
  }
  const body = req.body || {}
  const request = orderRequest(body, req.user.id)
  if (body.isLegacy !== undefined && typeof body.isLegacy !== 'boolean') return res.status(400).json({ error: 'Modo de ingreso inválido.' })
  const isLegacy = body.isLegacy === true
  if (!isLegacy && (body.previousReceivedOn != null || body.previousOrderNumber != null)) return res.status(400).json({ error: 'Las referencias anteriores corresponden a un equipo anterior.' })
  if (isLegacy && (body.isSimpleService || body.isExternal || (body.advance != null && Number(body.advance) !== 0))) return res.status(400).json({ error: 'El equipo anterior solo registra el saldo pendiente.' })
  const customer = await prisma.customer.findUnique({ where: { id: body.customerId } })
  if (!customer || customer.deletedAt) {
    return res.status(400).json({ error: 'Cliente inexistente o eliminado.' })
  }
  const brand = titleCase(String(body.brand || '').trim())
  const model = titleCase(String(body.model || '').trim())
  if (!brand) return res.status(400).json({ error: 'Elegí la marca del dispositivo.' })
  if (!model) return res.status(400).json({ error: 'Elegí el modelo del dispositivo.' })
  const deviceType = String(body.deviceType || 'Celular').trim().slice(0, 80)
  const diagnosisType = !isLegacy && body.diagnosisType === 'revision' ? 'revision' : 'visible'
  const isSimpleService = !!body.isSimpleService
  const isExternal = !!body.isExternal
  const externalTech = isExternal ? titleCase(String(body.externalTech || '').trim()) : ''
  const price = money(body.price, 'El presupuesto')
  const advance = money(body.advance, 'La seña')
  const storedPattern = body.noPin ? [] : unlockPattern(body.pattern)
  if (body.noContact !== undefined && typeof body.noContact !== 'boolean') return res.status(400).json({ error: 'Opción de comunicación inválida.' })
  const error = intakeError({ ...body, isLegacy, deviceType: String(body.deviceType || '').trim(), brand, model, pattern: storedPattern }, customer)
  if (error) return res.status(400).json({ error })


  try {
    const order = await commit(async (db) => {
      const existing = await previousOrderRequest(db, request, orderInclude)
      if (existing) return existing
      const counter = await db.orderCounter.upsert({
        where: { key: 'order' },
        update: { value: { increment: 1 } },
        create: { key: 'order', value: 1 },
      })
      const orderNumber = `OS${pad4(counter.value)}`
      const created = await db.order.create({
        data: {
          orderNumber,
          customerId: body.customerId,
          deviceType,
          brand,
          model,
          accessories: normalizeList(String(body.accessories || '')),
          conditions: normalizeList(String(body.conditions || ''), 'sentence'),
          pin: body.noPin ? '' : String(body.pin || ''),
          noPin: !!body.noPin,
          noContact: body.noContact === true,
          pattern: storedPattern,
          diagnosisType,
          isLegacy,
          previousReceivedOn: isLegacy ? body.previousReceivedOn || null : null,
          previousOrderNumber: isLegacy ? body.previousOrderNumber?.trim() || null : null,
          isSimpleService,
          isExternal,
          externalTech,
          issue: sentenceCase(String(body.issue || '')),
          fix: normalizeRepairs(body.fix),
          price,
          advance,
          status: isLegacy ? 'terminado' : 'recibido',
          receivedBy: req.user.id,
          createdAt: new Date(),
          history: {
            create: { status: isLegacy ? 'terminado' : 'recibido', by: req.user.id, at: new Date(), ...(isLegacy ? { note: 'Equipo anterior cargado · saldo pendiente registrado; sin cobro' } : {}) },
          },
        },
        include: orderInclude,
      })
      await bumpCatalog(db, brand, model, deviceType)
      await bumpFixUsage(db, body.fix)
      if (request) await db.config.create({ data: { key: request.key, value: { userId: request.userId, hash: request.hash, orderId: created.id } } })
      await audit(
        'create',
        'orders',
        created.id,
        req.user.id,
        `${isLegacy ? 'Equipo anterior' : 'Orden'} ${orderNumber} · ${brand} ${model} de ${customer.fullName}${diagnosisType === 'revision' ? ' (a revisión)' : ''}`,
        db,
      )
      return created
    }, { useTransaction: true })
    res.json({ ok: true, order: await decorateOrder(order) })
  } catch (e) {
    if (request && e.code === 'P2002') {
      const existing = await previousOrderRequest(prisma, request, orderInclude)
      if (existing) return res.json({ ok: true, order: await decorateOrder(existing) })
    }
    logError('Error creando orden:', e)
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Error al crear la orden.' })
  }
})

app.get('/api/orders', auth, async (req, res) => {
  const [{ ids, total }] = await prisma.$queryRaw(orderListQuery(req.query))
  const orders = ids.length ? await prisma.order.findMany({ where: { id: { in: ids } }, include: orderInclude }) : []
  const byId = new Map(orders.map(order => [order.id, order]))

  const list = []
  for (const id of ids) if (byId.has(id)) list.push(await decorateOrder(byId.get(id)))
  res.json({ orders: list, total })
})

app.get('/api/orders/:id', auth, async (req, res) => {
  const order = await prisma.order.findUnique({ where: { id: req.params.id }, include: orderInclude })
  if (!order || order.deletedAt) return res.status(404).json({ error: 'Orden no encontrada.' })
  res.json({ order: await decorateOrder(order) })
})

async function enrichOrderHtml(orderId) {
  if (!orderId) return { order: null, customer: null, terms: (await loadConfigValue('main'))?.terms }
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: orderInclude })
  if (!order || order.deletedAt) return null
  const [customer, config] = await Promise.all([
    prisma.customer.findUnique({ where: { id: order.customerId } }),
    loadConfigValue('main'),
  ])
  const users = await prisma.user.findMany({ where: { id: { in: [order.receivedBy, order.assignedTo].filter(Boolean) } } })
  const names = new Map(users.map((u) => [u.id, u.name]))
  const enriched = {
    ...order,
    receivedByName: order.receivedBy ? names.get(order.receivedBy) || '—' : '—',
  }
  return { order: enriched, customer, terms: config?.terms }
}

app.get(['/api/order-template/pdf', '/api/orders/:id/pdf'], auth, receptionOnly, async (req, res) => {
  try {
    const data = await enrichOrderHtml(req.params.id)
    if (!data) return res.status(404).json({ error: 'Orden no encontrada.' })
    const html = buildOrderHtml(data.order, data.customer, data.terms)
    const pdfStart = performance.now()
    const pdfBuffer = await htmlToPdf(html)
    res.set('Server-Timing', `pdf;dur=${(performance.now() - pdfStart).toFixed(1)}`)
    res.type('application/pdf')
    res.set('Content-Disposition', `inline; filename="orden-${data.order?.orderNumber || 'plantilla'}.pdf"`)
    res.send(pdfBuffer)
  } catch (err) {
    logError('Error generando PDF:', err)
    res.status(500).json({ error: 'No se pudo generar el PDF.' })
  }
})

app.get('/api/printers', auth, receptionOnly, async (req, res) => {
  try {
    const result = await listPrinters()
    if (!result.ok) return res.status(502).json({ printers: [], error: result.error })
    res.json({ printers: result.printers })
  } catch (err) {
    logError('Error listando impresoras:', err)
    res.status(500).json({ printers: [], error: 'No se pudo obtener la lista de impresoras.' })
  }
})

app.post(['/api/order-template/print', '/api/orders/:id/print'], auth, receptionOnly, async (req, res) => {
  const includeLabel = req.body?.includeLabel === undefined ? true : req.body.includeLabel
  if (typeof includeLabel !== 'boolean') return res.status(400).json({ error: 'La opción de imprimir etiqueta debe ser un booleano.' })
  const copies = req.body?.copies === undefined ? 2 : req.body.copies
  if (!Number.isInteger(copies) || copies < 1 || copies > 99) return res.status(400).json({ error: 'La cantidad de copias debe ser un entero entre 1 y 99.' })
  try {
    const data = await enrichOrderHtml(req.params.id)
    if (!data) return res.status(404).json({ error: 'Orden no encontrada.' })
    const html = buildOrderHtml(data.order, data.customer, data.terms)
    const pdfBuffer = await htmlToPdf(html)
    const printer = (req.body && req.body.printer) || null
    const result = await printPdf(pdfBuffer, printer, { copies })
    if (!result.ok) return res.status(502).json({ error: result.error || 'Error de impresión.' })
    // La orden ya se envió: un fallo de etiqueta no debe invitar a imprimirla otra vez.
    let labelError
    if (data.order && includeLabel) {
      try {
        const label = await sendLabel(data.order, data.customer, await getPrintConfig())
        if (!label.ok) labelError = label.error || 'No se pudo imprimir la etiqueta.'
      } catch (error) {
        logError('Error imprimiendo etiqueta de la orden:', error)
        labelError = 'No se pudo imprimir la etiqueta.'
      }
    }
    res.json({ ok: true, status: 'submitted', ...(labelError ? { labelError } : {}) })
  } catch (err) {
    logError('Error imprimiendo orden:', err)
    res.status(500).json({ error: 'No se pudo imprimir la orden.' })
  }
})

app.post('/api/orders/:id/pickup', auth, async (req, res) => {
  if (!['recepcion', 'admin'].includes(req.user.role)) return res.status(403).json({ error: 'Solo recepción o administradores pueden registrar el retiro.' })
  const order = await prisma.order.findUnique({ where: { id: req.params.id } })
  if (!order || order.deletedAt) return res.status(404).json({ error: 'Orden no encontrada.' })
  const { pickupBy, pickupName, pickupDni } = req.body || {}
  if (!['client', 'third'].includes(pickupBy)) {
    return res.status(400).json({ error: 'pickupBy inválido.' })
  }
  if (pickupBy === 'third') {
    if (!pickupName || !pickupName.trim()) {
      return res.status(400).json({ error: 'El nombre de quien retira es obligatorio.' })
    }
    if (!pickupDni || !pickupDni.trim()) {
      return res.status(400).json({ error: 'El DNI de quien retira es obligatorio.' })
    }
  }
  try {
    await commit(() => prisma.order.update({
      where: { id: req.params.id },
      data: {
        pickupBy,
        pickupName: pickupBy === 'third' ? pickupName.trim() : '',
        pickupDni: pickupBy === 'third' ? pickupDni.trim() : '',
      },
    }))
    res.json({ ok: true })
  } catch {
    res.status(500).json({ error: 'Error al guardar datos de retiro.' })
  }
})

app.get('/api/orders/:id/pickup-pdf', auth, receptionOnly, async (req, res) => {
  try {
    const order = await prisma.order.findUnique({ where: { id: req.params.id }, include: orderInclude })
    if (!order || order.deletedAt) return res.status(404).json({ error: 'Orden no encontrada.' })
    const customer = await prisma.customer.findUnique({ where: { id: order.customerId } })
    const users = await prisma.user.findMany({ where: { id: { in: [order.receivedBy].filter(Boolean) } } })
    const names = new Map(users.map((u) => [u.id, u.name]))
    const orderWithName = { ...order, receivedByName: names.get(order.receivedBy) || '—' }
    const pickup = { pickupBy: order.pickupBy, pickupName: order.pickupName, pickupDni: order.pickupDni }
    const html = buildPickupHtml(orderWithName, customer, pickup)
    const pdfBuffer = await htmlToPdf(html)
    res.type('application/pdf')
    res.set('Content-Disposition', `inline; filename="retiro-${order.orderNumber}.pdf"`)
    res.send(pdfBuffer)
  } catch (err) {
    logError('Error generando PDF de retiro:', err)
    res.status(500).json({ error: 'No se pudo generar el PDF de retiro.' })
  }
})

app.delete('/api/orders/:id', auth, adminOnly, async (req, res) => {
  const order = await prisma.order.findUnique({ where: { id: req.params.id } })
  if (!order) return res.status(404).json({ error: 'Orden no encontrada.' })
  if (order.deletedAt) return res.status(400).json({ error: 'La orden ya está eliminada.' })
  try {
    await commit(async () => {
      await prisma.order.update({ where: { id: req.params.id }, data: { deletedAt: new Date() } })
      await audit('delete', 'orders', order.id, req.user.id, `Baja de orden ${order.orderNumber}`)
    })
    res.json({ ok: true })
  } catch {
    res.status(500).json({ error: 'Error al eliminar la orden.' })
  }
})

// ---------- Estado de una orden ----------
app.post('/api/orders/:id/status', auth, async (req, res) => {
  const { status: requestedStatus, retiro, assignedTo, externalTech, pickup, rejectedCharge, cancelExternal } = req.body || {}
  const order = await prisma.order.findUnique({ where: { id: req.params.id }, include: orderInclude })
  if (!order) return res.status(404).json({ error: 'Orden no encontrada.' })
  if (order.deletedAt) return res.status(400).json({ error: 'La orden está eliminada.' })
  if (cancelExternal !== undefined && (typeof cancelExternal !== 'boolean' || cancelExternal && (order.status !== 'en_tercero' || requestedStatus !== 'recibido'))) return res.status(400).json({ error: 'Cancelación de servicio externo inválida.' })
  const status = order.status === 'en_tercero' && requestedStatus === 'recibido' && !cancelExternal ? 'devuelto_externo' : requestedStatus
  if (!ORDER_STATUSES.includes(status)) {
    return res.status(400).json({ error: 'Estado inválido.' })
  }

  if (pickup && typeof pickup === 'object') pickup.pickupDni = normalizeDni(pickup.pickupDni)
  const from = order.status
  const pendingExternal = isExternalDispatchPending(order)
  const externalForQuote = status === 'en_tercero' && !order.confirmed && (from === 'presupuesto' || pendingExternal && order.budgetDestination === 'externo' && Number(order.price) === 0)
  if (status === 'devuelto_externo') {
    if (!['recepcion', 'admin'].includes(req.user.role)) return res.status(403).json({ error: 'Recepción debe registrar la llegada del equipo.' })
    return handleExternalReturn(req, res, { ...req.body, decision: 'receive' }, order)
  }
  const versionError = quoteVersionError(order, req.body?.expected)
  if (versionError) return res.status(versionError.status).json({ error: versionError.error })
  const previousAssignedTo = order.assignedTo
  const role = req.user.role
  const isTech = ['tecnico', 'admin'].includes(role)
  const isCounter = ['recepcion', 'admin'].includes(role)
  const returningToWorkshop = from === 'terminado' && status === 'recibido'
  if (from === 'terminado' && status === 'presupuesto') return res.status(400).json({ error: 'Usá Reabrir presupuesto para indicar cómo continuará el equipo.' })
  const returningBudgetToReview = from === 'presupuesto' && status === 'en_revision'
  if (returningBudgetToReview && !isCounter) return res.status(403).json({ error: 'Solo recepción o administración puede devolver el presupuesto a revisión.' })
  if (returningBudgetToReview && !previousAssignedTo) return res.status(400).json({ error: 'Asigná un técnico antes de devolver el equipo a revisión.' })
  if (returningBudgetToReview && assignedTo !== undefined && assignedTo !== previousAssignedTo) return res.status(400).json({ error: 'La devolución a revisión conserva el técnico actual. Usá Reasignar técnico para cambiarlo.' })
  if (returningToWorkshop && !isCounter) return res.status(403).json({ error: 'Solo recepción o administración puede devolver el equipo al taller sin asignación.' })
  if (returningToWorkshop && order.notified) return res.status(400).json({ error: 'Desmarcá el aviso al cliente antes de devolver el equipo al taller.' })
  if ((from === 'devuelto_externo' || status === 'devuelto_externo') && !isCounter) return res.status(403).json({ error: 'Recepción debe decidir el destino del equipo que regresó del externo.' })
  let rejectionAmount
  if (status === 'presupuesto_rechazado') {
    if (!isCounter) return res.status(403).json({ error: 'Solo recepción o administración puede registrar un rechazo.' })
    if (from !== 'presupuesto' || !order.price || (!order.notified && !order.noContact) || order.confirmed) return res.status(400).json({ error: 'El presupuesto debe estar avisado y pendiente de respuesta.' })
    if (!['number', 'string'].includes(typeof rejectedCharge) || String(rejectedCharge).trim() === '') return res.status(400).json({ error: 'Ingresá el importe de retiro, incluso si es cero.' })
    rejectionAmount = money(rejectedCharge, 'El importe de retiro')
  } else if (rejectedCharge !== undefined) return res.status(400).json({ error: 'El importe de retiro solo corresponde al rechazo.' })
  if (pickup !== undefined) {
    if (status !== 'entregado' || !isCounter) return res.status(403).json({ error: 'Solo recepción puede registrar una entrega.' })
    if (!['client', 'third'].includes(pickup?.pickupBy)) return res.status(400).json({ error: 'Indicá quién retira el equipo.' })
    if (pickup.pickupBy === 'third' && (!String(pickup.pickupName || '').trim() || !/^\d{6,8}$/.test(String(pickup.pickupDni || '').trim()))) {
      return res.status(400).json({ error: 'Ingresá el nombre y un DNI válido de quien retira.' })
    }
  }

  // Se puede asignar el técnico junto con la transición (asignación diferida).
  if (assignedTo !== undefined) {
    if (role === 'tecnico' && (assignedTo !== req.user.id || previousAssignedTo && previousAssignedTo !== req.user.id)) return res.status(403).json({ error: 'No podés tomar un equipo asignado a otro técnico.' })
    const canAssign = ['tecnico', 'admin', 'recepcion'].includes(role)
    if (!canAssign) return res.status(403).json({ error: 'No tenés permiso para asignar un técnico.' })
    if (assignedTo) {
      const tech = await prisma.user.findFirst({ where: { id: assignedTo, active: true, role: 'tecnico' } })
      if (!tech) return res.status(400).json({ error: 'Técnico no encontrado.' })
    }
    order.assignedTo = assignedTo
  }

  const allowed = cancelExternal || allowedTransitions(order).includes(status)
  if (!allowed) {
    return res.status(400).json({ error: status === 'en_reparacion' && hasPendingParts(order) ? 'Recepción debe registrar la entrega de todos los repuestos antes de retomar la reparación.' : `No se puede pasar de "${from}" a "${status}".` })
  }
  if (role === 'tecnico' && ['en_revision', 'en_reparacion', 'terminado', 'falta_repuestos', 'presupuesto'].includes(status) && order.assignedTo !== req.user.id) {
    return res.status(403).json({ error: 'Solo el técnico encargado puede realizar esta acción.' })
  }
  if (from === 'presupuesto' && status === 'en_reparacion' && !order.confirmed) {
    return res.status(400).json({ error: 'El cliente debe confirmar el arreglo antes de reparar.' })
  }
  if (from === 'presupuesto' && status === 'en_reparacion' && order.budgetDestination && order.budgetDestination !== 'taller') return res.status(400).json({ error: 'Este presupuesto debe resolverse en recepción; no está destinado al taller.' })
  if (from === 'presupuesto' && status === 'en_tercero' && isExternalAway(order)) return res.status(400).json({ error: 'El equipo ya está con un técnico externo. Registrá su regreso antes de enviarlo de nuevo.' })
  if (status === 'en_reparacion' && !order.assignedTo) {
    return res.status(400).json({ error: 'Asigná un técnico antes de iniciar la reparación.' })
  }
  if (status === 'en_revision' && !order.assignedTo) {
    return res.status(400).json({ error: 'Asigná un técnico antes de iniciar la revisión.' })
  }
  if (['en_revision', 'devuelto_externo'].includes(from) && status === 'presupuesto' && !(order.fix || '').trim()) {
    return res.status(400).json({ error: 'Registrá al menos una reparación antes de pasar a presupuesto.' })
  }
  if (status === 'entregado' && !order.notified && !(order.noContact && ['terminado', 'presupuesto_rechazado'].includes(from)) && !retiro) {
    return res.status(400).json({ error: 'Marcá primero al cliente como avisado antes de entregar el equipo.' })
  }
  if (status === 'en_tercero' && !isCounter) {
    return res.status(403).json({ error: 'Solo recepción (o el admin) puede enviar a técnico externo.' })
  }
  if (status === 'en_tercero' && (externalTech !== undefined && typeof externalTech !== 'string' || from === 'en_tercero' && !externalTech?.trim())) {
    return res.status(400).json({ error: 'Seleccioná el técnico externo.' })
  }
  if (from === 'en_tercero' && !isCounter) {
    return res.status(403).json({ error: 'Solo recepción (o el admin) puede recibir de técnico externo.' })
  }
  if (!returningBudgetToReview && !['en_tercero', 'devuelto_externo'].includes(from) && ['en_revision', 'en_reparacion', 'terminado', 'falta_repuestos'].includes(status) && !isTech && !(status === 'terminado' && order.isSimpleService)) {
    return res.status(403).json({ error: 'Solo el técnico (o el admin) puede realizar esta acción.' })
  }
  if (status === 'presupuesto' && !['recepcion', 'admin', 'tecnico'].includes(role)) {
    return res.status(403).json({ error: 'Solo recepción o administradores pueden cargar el presupuesto.' })
  }
  if (status === 'entregado' && !isCounter) {
    return res.status(403).json({ error: 'Solo recepción (o el admin) puede entregar un equipo.' })
  }
  if (status === 'recibido' && from === 'entregado' && !isCounter) {
    return res.status(403).json({ error: 'Solo recepción (o el admin) puede recibir un reingreso por garantía.' })
  }

  try {
    const updated = await commit(async (db) => {
      // Reserva la versión leída para evitar dos transiciones simultáneas.
      const locked = await db.order.updateMany({ where: { id: order.id, status: from, assignedTo: previousAssignedTo, deletedAt: null, ...(returningToWorkshop ? { notified: false } : {}), ...(from === 'presupuesto' ? budgetVersion(order) : {}), ...(from === 'en_tercero' ? { externalTech: order.externalTech, externalSentAt: order.externalSentAt, externalReturnAt: order.externalReturnAt } : {}) }, data: { status } })
      if (!locked.count) throw Object.assign(new Error('La orden cambió en otro equipo. Actualizá e intentá nuevamente.'), { status: 409 })
      if (status === 'en_reparacion') {
        const current = await db.order.findUnique({ where: { id: order.id }, include: { spareParts: true } })
        if (!current || hasPendingParts(current)) throw Object.assign(new Error('Cambió la entrega de repuestos. Revisá los pendientes antes de retomar.'), { status: 409 })
      }
      const previous = order.status
      let note
      if (status === 'presupuesto_rechazado') note = `Presupuesto rechazado: $${order.price}. Importe de retiro: $${rejectionAmount}`
      else if (status === 'entregado' && retiro) note = 'Cliente retiró el equipo'
      else if (status === 'entregado' && previous === 'presupuesto' && !retiro) note = 'Cliente rechazó el presupuesto'
      else if (status === 'recibido' && previous === 'entregado') note = 'Reingreso por garantía'
      else if (returningToWorkshop) note = 'Devuelto al taller sin técnico asignado'
      else if (returningBudgetToReview) note = 'Devuelto a revisión con el mismo técnico. El presupuesto requiere nuevo aviso y aprobación.'
      else if (status === 'falta_repuestos') note = 'Esperando repuestos'
      else if (status === 'en_reparacion' && previous === 'falta_repuestos') note = 'Repuestos recibidos'
      else if (status === 'en_tercero') note = externalTech?.trim() ? `Enviado a técnico externo: ${externalTech.trim()}` : 'Derivado a servicio externo; pendiente de asignar técnico y confirmar envío'
      else if (from === 'en_tercero') note = cancelExternal ? 'Envío a técnico externo cancelado' : 'Presupuesto del técnico externo; el equipo sigue fuera del local.'
      else if (from === 'devuelto_externo') note = status === 'recibido' ? 'Recepción envió el equipo al taller tras el regreso del externo' : status === 'terminado' ? 'Recepción marcó listo el equipo que regresó del externo' : status === 'presupuesto' ? 'Recepción pasó a presupuesto el equipo que regresó del externo; requiere nuevo aviso y aprobación' : 'Recepción resolvió el regreso del externo'
      else if (assignedTo !== undefined) {
        const t = assignedTo ? await prisma.user.findUnique({ where: { id: assignedTo } }) : null
        note = `Asignado a ${assignedTo ? (t?.name || '—') : 'sin técnico'}`
      }
      if (externalForQuote) {
        note += ' · Para revisión y presupuesto; sin aprobación de reparación'
        if (Number(order.price) > 0) note += ` · Presupuesto: $${order.price} → $0`
      }
      if (status === 'en_tercero' && previousAssignedTo) note += ' · Técnico interno desasignado'

      const data = {
        status,
        ...(returningToWorkshop ? { assignedTo: null, acceptedAt: null, isSimpleService: false, isExternal: false, notified: false, notifiedAt: null, notifiedBy: null } : {}),
        ...(returningBudgetToReview ? { isSimpleService: false, isExternal: false, notified: false, notifiedAt: null, notifiedBy: null, confirmed: false, confirmedAt: null, confirmedBy: null } : {}),
        ...(assignedTo !== undefined && assignedTo !== previousAssignedTo ? { acceptedAt: null } : {}),
        ...(['en_revision', 'en_reparacion'].includes(status) && (!order.acceptedAt || assignedTo !== undefined && assignedTo !== previousAssignedTo) && (from === 'recibido' || assignedTo !== undefined && assignedTo !== previousAssignedTo) ? { acceptedAt: new Date() } : {}),
        ...(status === 'presupuesto_rechazado' ? { rejectedCharge: rejectionAmount, rejectedAt: new Date(), rejectedBy: req.user.id, confirmed: false, confirmedAt: null, confirmedBy: null } : {}),
        ...(assignedTo !== undefined && !returningToWorkshop ? { assignedTo: assignedTo || null } : {}),
        ...(status === 'recibido' && previous === 'entregado' ? {
          warrantyReturn: true, deliveredAt: null, deliveredBy: null,
          acceptedAt: null, rejectedCharge: null, rejectedAt: null, rejectedBy: null,
          pickupBy: '', pickupName: '', pickupDni: '',
          notified: false, notifiedAt: null, notifiedBy: null,
          confirmed: false, confirmedAt: null, confirmedBy: null,
        } : {}),
        ...(status === 'entregado' ? { warrantyReturn: false } : {}),
        ...(status === 'en_tercero' ? { assignedTo: null, acceptedAt: null, externalTech: externalTech?.trim() || '', externalSentAt: externalTech?.trim() ? new Date() : null, externalReturnAt: null } : {}),
        ...(externalForQuote ? { price: 0, budgetDestination: 'externo', notified: false, notifiedAt: null, notifiedBy: null, confirmed: false, confirmedAt: null, confirmedBy: null } : {}),
        ...(cancelExternal ? { externalTech: '', externalSentAt: null, externalReturnAt: null, isExternal: false } : {}),
        ...(status === 'devuelto_externo' || from === 'devuelto_externo' && status === 'recibido' ? { assignedTo: null, acceptedAt: null } : {}),
        ...(!returningBudgetToReview && !['en_tercero', 'devuelto_externo'].includes(from) && ['en_revision', 'en_reparacion', 'terminado', 'falta_repuestos'].includes(status) ? { repairedBy: req.user.id } : {}),
        ...(['presupuesto', 'terminado'].includes(status) ? { notified: false, notifiedAt: null, notifiedBy: null } : {}),
        ...(status === 'presupuesto' ? { confirmed: false, confirmedAt: null, confirmedBy: null } : {}),
        ...(status === 'entregado' ? { deliveredAt: new Date(), deliveredBy: req.user.id } : {}),
        ...(pickup ? {
          pickupBy: pickup.pickupBy,
          pickupName: pickup.pickupBy === 'third' ? String(pickup.pickupName).trim() : '',
          pickupDni: pickup.pickupBy === 'third' ? String(pickup.pickupDni).trim() : '',
        } : {}),
      }
      await db.order.update({
        where: { id: req.params.id },
        data: {
          ...data,
          history: { create: { status, at: new Date(), by: req.user.id, note: note || '' } },
        },
      })
      await audit(
        'status',
        'orders',
        order.id,
        req.user.id,
        `${order.orderNumber} · ${order.brand} ${order.model}: estado "${status}"`,
        db,
      )
      return db.order.findUnique({ where: { id: req.params.id }, include: orderInclude })
    }, { useTransaction: true })
    res.json({ ok: true, order: await decorateOrder(updated) })
  } catch (e) {
    logError('Error en cambio de estado:', e)
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Error al cambiar el estado.' })
  }
})

// ---------- Edición de notas / presupuesto del técnico ----------
async function handleExternalReturn(req, res, body = req.body || {}, loadedOrder) {
  const order = loadedOrder || await prisma.order.findUnique({ where: { id: req.params.id }, include: orderInclude })
  if (!order) return res.status(404).json({ error: 'Orden no encontrada.' })
  if (order.deletedAt) return res.status(400).json({ error: 'La orden está eliminada.' })
  const expected = body.expected || {}
  const version = externalReturnVersion(order)
  if (typeof expected !== 'object' || Array.isArray(expected) || Object.keys(expected).some(key => !(key in version))) return res.status(400).json({ error: 'Versión del regreso inválida.' })
  const repeatingArrival = body.decision === 'receive' && order.status === 'devuelto_externo' && order.externalReturnAt &&
    expected.externalTech === version.externalTech && expected.externalSentAt === version.externalSentAt
  if (Object.entries(expected).some(([key, value]) => version[key] !== value && !(repeatingArrival && ['status', 'externalReturnAt'].includes(key)))) return res.status(409).json({ error: 'La orden cambió. Revisá el envío, el importe y el trabajo antes de continuar.' })
  try {
    const { data, note, unchanged } = planExternalReturn(order, body, req.user.id)
    if (unchanged) return res.json({ ok: true, order: await decorateOrder(order) })
    const updated = await commit(async db => {
      const locked = await db.order.updateMany({ where: { id: order.id, deletedAt: null, status: order.status, price: order.price, fix: order.fix, assignedTo: order.assignedTo, notified: order.notified, confirmed: order.confirmed, budgetDestination: order.budgetDestination, externalTech: order.externalTech, externalSentAt: order.externalSentAt, externalReturnAt: order.externalReturnAt }, data: { status: data.status } })
      if (!locked.count) throw Object.assign(new Error('La orden cambió en otro equipo. Conservamos tu decisión; revisá antes de guardar.'), { status: 409 })
      await db.order.update({ where: { id: order.id }, data: { ...data, history: { create: { status: data.status, at: new Date(), by: req.user.id, note } } } })
      await audit('status', 'orders', order.id, req.user.id, `${order.orderNumber} · ${note}`, db)
      return db.order.findUnique({ where: { id: order.id }, include: orderInclude })
    }, { useTransaction: true })
    res.json({ ok: true, order: await decorateOrder(updated) })
  } catch (error) { res.status(error.status || 500).json({ error: error.status ? error.message : 'No se pudo registrar el regreso de externo.' }) }
}
app.post('/api/orders/:id/external-return', auth, receptionOnly, (req, res) => handleExternalReturn(req, res))

app.put('/api/orders/:id', auth, async (req, res) => {
  if (['addSparePart', 'editSparePart', 'deleteSparePart'].some(key => req.body?.[key] !== undefined)) return partsService.legacy(req, res)
  const order = await prisma.order.findUnique({ where: { id: req.params.id }, include: orderInclude })
  if (!order) return res.status(404).json({ error: 'Orden no encontrada.' })
  if (order.deletedAt) return res.status(400).json({ error: 'La orden está eliminada.' })
  const {
    deviceType, brand, model, pin, noPin, noContact, pattern, accessories, conditions,
    technicianNotes, fix: requestedFix, price, advance, customerId, customer, issue, note, editNote, deleteNote, isSimpleService, isExternal, diagnosisType, previousReceivedOn, previousOrderNumber,
    sendToBudget, reopenBudget, budgetDestination,
  } = req.body || {}
  const fix = !order.isLegacy && diagnosisType === 'revision' && order.diagnosisType !== 'revision' ? '' : requestedFix
  const role = req.user.role
  const isAssignedTech = (role === 'tecnico' && order.assignedTo === req.user.id) || role === 'admin'
  const isEmpOrAdmin = ['recepcion', 'admin'].includes(role)
  if (req.body?.isLegacy !== undefined && (typeof req.body.isLegacy !== 'boolean' || req.body.isLegacy !== !!order.isLegacy)) return res.status(400).json({ error: 'El origen de la orden no se puede cambiar.' })
  if (!order.isLegacy && (previousReceivedOn !== undefined || previousOrderNumber !== undefined)) return res.status(400).json({ error: 'Las referencias anteriores corresponden a un equipo anterior.' })
  const metadataError = legacyMetadataError({ previousReceivedOn, previousOrderNumber })
  if (metadataError) return res.status(400).json({ error: metadataError })
  if (order.isLegacy && advance !== undefined && Number(advance) !== Number(order.advance || 0)) return res.status(400).json({ error: 'El equipo anterior solo registra el saldo pendiente.' })
  if (order.isLegacy && price !== undefined && (!['number', 'string'].includes(typeof price) || String(price).trim() === '')) return res.status(400).json({ error: 'Ingresá un saldo pendiente válido, incluso si es cero.' })
  const editsIntakeWork = isEmpOrAdmin && (['recibido', 'devuelto_externo'].includes(order.status) || order.isLegacy && order.status === 'terminado' || order.status === 'en_revision' && diagnosisType !== undefined && diagnosisType !== order.diagnosisType)
  if (order.rejectedAt && (fix !== undefined || price !== undefined)) return res.status(400).json({ error: 'El presupuesto rechazado se conserva como referencia y no se puede modificar.' })
  const expected = req.body?.expected || {}
  const comparableFields = ['deviceType', 'brand', 'model', 'pin', 'noPin', 'noContact', 'pattern', 'accessories', 'conditions', 'issue', 'fix', 'price', 'advance', 'customerId', 'isSimpleService', 'isExternal', 'diagnosisType', 'status', 'previousReceivedOn', 'previousOrderNumber', 'budgetDestination']
  if (typeof expected !== 'object' || Array.isArray(expected) || Object.keys(expected).some((key) => !comparableFields.includes(key))) return res.status(400).json({ error: 'Versión de edición inválida.' })
  if (Object.entries(expected).some(([key, value]) => JSON.stringify(order[key]) !== JSON.stringify(value))) return res.status(409).json({ error: 'La orden cambió en otro equipo. Conservamos tu borrador; revisá los cambios antes de guardar.' })
  if (sendToBudget && (!isAssignedTech || fix === undefined || order.status !== 'en_reparacion')) return res.status(400).json({ error: 'Solo el técnico encargado puede enviar un cambio de trabajo a presupuesto.' })
  if (price !== undefined) money(price, 'El presupuesto')
  if (advance !== undefined) money(advance, 'La seña')
  if (reopenBudget !== undefined && (typeof reopenBudget !== 'boolean' || reopenBudget && order.status !== 'terminado')) return res.status(400).json({ error: 'Solo se puede reabrir el presupuesto de un equipo listo.' })
  if ((reopenBudget || budgetDestination !== undefined) && !isEmpOrAdmin) return res.status(403).json({ error: 'Solo recepción o administración puede decidir la continuación del presupuesto.' })
  if (order.isLegacy && (reopenBudget || budgetDestination !== undefined)) return res.status(400).json({ error: 'Un equipo anterior solo registra su saldo pendiente.' })
  if (budgetDestination !== undefined && (!BUDGET_DESTINATIONS.includes(budgetDestination) || !['presupuesto', 'terminado'].includes(order.status))) return res.status(400).json({ error: 'Destino del presupuesto inválido.' })
  if (budgetDestination === 'retiro' && order.status !== 'terminado' && order.budgetDestination !== 'retiro') return res.status(400).json({ error: 'Solo un equipo ya reparado puede quedar listo al aprobar el presupuesto.' })
  if (reopenBudget && !(fix ?? order.fix)?.trim()) return res.status(400).json({ error: 'Indicá el trabajo del nuevo presupuesto.' })

  if (fix !== undefined && !isAssignedTech && !editsIntakeWork) {
    return res.status(403).json({ error: 'Solo el técnico encargado puede modificar el tipo de reparación.' })
  }
  if (price !== undefined && !isEmpOrAdmin) {
    return res.status(403).json({ error: 'Solo recepción o administradores pueden cargar el presupuesto.' })
  }
  if (technicianNotes !== undefined && !isAssignedTech) {
    return res.status(403).json({ error: 'Solo el técnico encargado puede editar las notas.' })
  }
  if (note !== undefined && !isAssignedTech && !(isEmpOrAdmin && order.status === 'devuelto_externo')) {
    return res.status(403).json({ error: 'Solo el técnico encargado puede agregar notas.' })
  }
  if (editNote !== undefined) {
    const noteId = editNote?.id
    const entry = (order.notes || []).find((n) => n.id === noteId)
    if (!entry) return res.status(404).json({ error: 'Nota no encontrada.' })
    if (entry.by !== req.user.id && role !== 'admin') {
      return res.status(403).json({ error: 'Solo podés editar tus propias notas.' })
    }
  }
  if (deleteNote !== undefined) {
    const noteId = deleteNote?.id
    const entry = (order.notes || []).find((n) => n.id === noteId)
    if (!entry) return res.status(404).json({ error: 'Nota no encontrada.' })
    if (entry.by !== req.user.id && role !== 'admin') {
      return res.status(403).json({ error: 'Solo podés eliminar tus propias notas.' })
    }
  }
  if (noContact !== undefined && typeof noContact !== 'boolean') return res.status(400).json({ error: 'Opción de comunicación inválida.' })
  if (isExternal !== undefined && typeof isExternal !== 'boolean') return res.status(400).json({ error: 'Opción de servicio externo inválida.' })
  if (isSimpleService !== undefined && typeof isSimpleService !== 'boolean') return res.status(400).json({ error: 'Opción de servicio simple inválida.' })
  if (diagnosisType !== undefined && !['revision', 'visible'].includes(diagnosisType)) return res.status(400).json({ error: 'Tipo de ingreso inválido.' })
  const equipFields = [deviceType, brand, model, pin, noPin, noContact, pattern, accessories, conditions, issue, isSimpleService, isExternal, diagnosisType, advance, customerId, customer, previousReceivedOn, previousOrderNumber]
  const touchesEquip = equipFields.some((v) => v !== undefined)
  if (touchesEquip && !isEmpOrAdmin) {
    return res.status(403).json({ error: 'Solo recepción o administradores pueden editar los detalles del equipo.' })
  }
  if (customerId !== undefined && customerId !== null && (typeof customerId !== 'string' || !customerId)) return res.status(400).json({ error: 'Cliente inválido.' })
  if (customerId === null && customer === undefined) return res.status(400).json({ error: 'Ingresá los datos del nuevo cliente.' })
  if (customer !== undefined && (!customer || typeof customer !== 'object' || Array.isArray(customer) || Object.keys(customer).some((key) => !CUSTOMER_FIELDS.includes(key)))) return res.status(400).json({ error: 'Datos del cliente inválidos.' })
  const expectedCustomer = req.body?.expectedCustomer || {}
  if (typeof expectedCustomer !== 'object' || Array.isArray(expectedCustomer) || Object.keys(expectedCustomer).some((key) => !CUSTOMER_FIELDS.includes(key))) return res.status(400).json({ error: 'Versión de cliente inválida.' })
  if (isExternal !== undefined && order.status !== 'recibido') return res.status(400).json({ error: 'La marca de servicio externo se edita en el ingreso. Para un equipo enviado, registrá el regreso.' })
  if (diagnosisType !== undefined && !['recibido', 'en_revision'].includes(order.status)) return res.status(400).json({ error: 'El tipo de ingreso se corrige mientras el equipo está recibido o en revisión.' })
  if (diagnosisType === 'visible' && diagnosisType !== order.diagnosisType) {
    if (!normalizeRepairs(fix ?? order.fix)) return res.status(400).json({ error: 'Indicá el trabajo a realizar.' })
    if (!(money(price ?? order.price, 'El presupuesto') > 0)) return res.status(400).json({ error: 'Ingresá el presupuesto del arreglo.' })
  }
  if (fix !== undefined && order.status !== 'devuelto_externo' && (diagnosisType ?? order.diagnosisType) === 'revision' && normalizeRepairs(fix) && !(order.fix || '').trim() && (!order.assignedTo || order.status !== 'en_revision')) {
    return res.status(400).json({ error: 'Asigná un técnico y pasá la orden a revisión antes de definir el arreglo.' })
  }

  try {
    const updated = await commit(async (db) => {
      if (Object.keys(expected).length || sendToBudget || reopenBudget || budgetDestination !== undefined || price !== undefined || fix !== undefined || isExternal !== undefined || diagnosisType !== undefined || customerId !== undefined || customer !== undefined || previousReceivedOn !== undefined || previousOrderNumber !== undefined || order.isLegacy) {
        const locked = await db.order.updateMany({ where: { id: order.id, deletedAt: null, status: order.status, ...expected, ...(price !== undefined || fix !== undefined || reopenBudget || budgetDestination !== undefined ? { price: order.price, fix: order.fix, notified: order.notified, confirmed: order.confirmed, budgetDestination: order.budgetDestination } : {}), ...(customerId !== undefined || customer !== undefined ? { customerId: order.customerId } : {}), ...(diagnosisType !== undefined ? { diagnosisType: order.diagnosisType } : {}), ...(isExternal !== undefined ? { isExternal: order.isExternal } : {}), ...(expected.pattern ? { pattern: { equals: expected.pattern } } : {}) }, data: { status: order.status } })
        if (!locked.count) throw Object.assign(new Error('La orden cambió en otro equipo. Revisá los cambios antes de guardar.'), { status: 409 })
      }
      const workChanged = fix !== undefined && normalizeRepairs(fix) !== normalizeRepairs(order.fix)
      const priceChanged = price !== undefined && Number(price) !== Number(order.price || 0)
      const clearPreviousBudget = !order.isLegacy && workChanged && !priceChanged && Number(order.price) > 0 &&
        ['recibido', 'en_revision', 'en_reparacion', 'falta_repuestos', 'presupuesto', 'terminado', 'en_tercero', 'devuelto_externo'].includes(order.status)
      const requiresBudgetReview = !order.isLegacy && (
        reopenBudget ||
        (workChanged || priceChanged) && ['presupuesto', 'en_reparacion', 'terminado'].includes(order.status) ||
        clearPreviousBudget && !!normalizeRepairs(fix) ||
        priceChanged && ['recibido', 'en_revision', 'falta_repuestos', 'en_tercero', 'devuelto_externo'].includes(order.status)
      )

      const updateData = {}
      const historyCreates = []
      const editNotes = []
      if (budgetDestination !== undefined) {
        updateData.budgetDestination = budgetDestination
        if (budgetDestination !== (order.budgetDestination || 'taller')) historyCreates.push({ status: order.status, at: new Date(), by: req.user.id, note: `Continuación del presupuesto: ${budgetDestination}` })
      }
      let editedCustomer = order.customer
      if (customerId !== undefined || customer !== undefined) {
        const targetId = customerId === undefined ? order.customerId : customerId
        const target = targetId ? await db.customer.findUnique({ where: { id: targetId } }) : null
        if (targetId && (!target || target.deletedAt)) throw Object.assign(new Error('Cliente inexistente o eliminado.'), { status: 400 })
        if (target && target.id !== order.customerId && customer === undefined) {
          const locked = await db.customer.updateMany({ where: { id: target.id, deletedAt: null, fullName: target.fullName }, data: { fullName: target.fullName } })
          if (!locked.count) throw Object.assign(new Error('El cliente cambió en otra sesión. Revisá sus datos antes de guardar.'), { status: 409 })
        }
        let savedCustomer = target
        if (customer !== undefined) {
          const values = customerData({ ...target, ...customer })
          if (values.dni && (!target || values.dni !== target.dni)) {
            await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'customer-dni:' + values.dni}))::text`
            if (await db.customer.findFirst({ where: { deletedAt: null, dni: values.dni, ...(target ? { id: { not: target.id } } : {}) } })) throw Object.assign(new Error(`Ya existe un cliente con el DNI ${values.dni}. Buscalo antes de guardar.`), { status: 400 })
          }
          if (target) {
            if (Object.entries(expectedCustomer).some(([key, value]) => target[key] !== value)) throw Object.assign(new Error('El cliente cambió en otra sesión. Revisá sus datos antes de guardar.'), { status: 409 })
            const changes = Object.fromEntries(Object.keys(customer).filter((key) => values[key] !== target[key]).map((key) => [key, values[key]]))
            if (Object.keys(changes).length || target.id !== order.customerId) {
              const locked = await db.customer.updateMany({ where: { id: target.id, deletedAt: null, fullName: target.fullName, ...Object.fromEntries(Object.keys(changes).map((key) => [key, target[key]])) }, data: Object.keys(changes).length ? changes : { fullName: target.fullName } })
              if (!locked.count) throw Object.assign(new Error('El cliente cambió en otra sesión. Revisá sus datos antes de guardar.'), { status: 409 })
              const labels = { fullName: 'Nombre del cliente', dni: 'DNI', address: 'Domicilio', phone: 'Teléfono', phone2: 'Teléfono 2', phone3: 'Teléfono 3' }
              for (const [key, value] of Object.entries(changes)) editNotes.push(`${labels[key]}: ${target[key] || 'Sin datos'} → ${value || 'Sin datos'}`)
              if (Object.keys(changes).length) await audit('update', 'customers', target.id, req.user.id, `Edición desde ${order.orderNumber}`, db)
            }
            savedCustomer = { ...target, ...changes }
          } else {
            savedCustomer = await db.customer.create({ data: { id: uid(), ...values, createdAt: new Date() } })
            await audit('create', 'customers', savedCustomer.id, req.user.id, `Alta desde ${order.orderNumber}`, db)
          }
        }
        if (savedCustomer.id !== order.customerId) {
          updateData.customerId = savedCustomer.id
          editNotes.push(`Cliente: ${order.customer?.fullName || 'Sin datos'} (${order.customer?.dni || 'Sin DNI'}) → ${savedCustomer.fullName} (${savedCustomer.dni || 'Sin DNI'})`)
        }
        editedCustomer = savedCustomer
      }
      if (diagnosisType !== undefined) {
        updateData.diagnosisType = diagnosisType
        if (diagnosisType !== order.diagnosisType) historyCreates.push({ status: order.status, at: new Date(), by: req.user.id, note: `Tipo de ingreso: ${diagnosisType === 'revision' ? 'Revisión' : 'Reparación'}` })
      }
      if (requiresBudgetReview || clearPreviousBudget) {
        Object.assign(updateData, { confirmed: false, confirmedAt: null, confirmedBy: null, notified: false, notifiedAt: null, notifiedBy: null })
      }
      if (requiresBudgetReview) {
        if (!clearPreviousBudget && Number(price ?? order.price) > 0 && !normalizeRepairs(fix ?? order.fix)) throw Object.assign(new Error('Indicá el trabajo del nuevo presupuesto.'), { status: 400 })
        const destination = budgetDestination ?? (
          order.status === 'terminado' ? 'retiro' :
          order.status === 'en_tercero' || order.status === 'recibido' && order.isExternal ? 'externo' :
          ['presupuesto', 'devuelto_externo'].includes(order.status) ? order.budgetDestination || 'taller' : 'taller'
        )
        Object.assign(updateData, { status: 'presupuesto', budgetDestination: destination })
        if (order.status === 'recibido' && !order.isExternal && !order.externalReturnAt) Object.assign(updateData, { externalTech: '', externalSentAt: null })
        historyCreates.push({ status: 'presupuesto', at: new Date(), by: req.user.id, note: priceChanged ? 'Presupuesto actualizado; requiere nuevo aviso y aprobación' : 'Trabajo actualizado; requiere nuevo presupuesto y aprobación' })
      }

      if (deviceType !== undefined) updateData.deviceType = String(deviceType)
      if (brand !== undefined) updateData.brand = String(brand)
      if (model !== undefined) updateData.model = String(model)
      if (pin !== undefined) updateData.pin = String(pin)
      if (noPin !== undefined) updateData.noPin = !!noPin
      if (noContact !== undefined) updateData.noContact = noContact
      if (pattern !== undefined) updateData.pattern = unlockPattern(pattern)
      if (noPin === true) { updateData.pin = ''; updateData.pattern = [] }
      if (accessories !== undefined) updateData.accessories = normalizeList(String(accessories))
      if (conditions !== undefined) updateData.conditions = normalizeList(String(conditions), 'sentence')
      if (technicianNotes !== undefined) updateData.technicianNotes = sentenceCase(String(technicianNotes))
      if (issue !== undefined) updateData.issue = sentenceCase(String(issue))
      if (isSimpleService !== undefined) updateData.isSimpleService = !!isSimpleService
      if (advance !== undefined) updateData.advance = money(advance, 'La seña')
      if (previousReceivedOn !== undefined) updateData.previousReceivedOn = previousReceivedOn || null
      if (previousOrderNumber !== undefined) updateData.previousOrderNumber = previousOrderNumber?.trim() || null
      if (isExternal !== undefined) {
        updateData.isExternal = isExternal
        if (isExternal !== order.isExternal) historyCreates.push({ status: order.status, at: new Date(), by: req.user.id, note: isExternal ? 'Marcado para servicio externo' : 'Servicio externo desmarcado' })
      }

      const prevPrice = order.price
      if (price !== undefined || clearPreviousBudget) {
        updateData.price = clearPreviousBudget ? 0 : money(price, 'El presupuesto')
        if (updateData.price !== Number(prevPrice || 0)) {
          historyCreates.push({ status: updateData.status || order.status, at: new Date(), by: req.user.id, note: `${order.isLegacy ? 'Saldo pendiente' : 'Presupuesto'}: $${Number(prevPrice) || 0} → $${updateData.price}` })
        }
      }
      if (fix !== undefined) {
        updateData.fix = normalizeRepairs(fix)
        if (updateData.fix !== order.fix) {
          historyCreates.push({ status: order.status, at: new Date(), by: req.user.id, note: `Arreglo: ${updateData.fix || 'sin definir'}${order.fix ? ` (anterior: ${order.fix})` : ''}` })
          await bumpFixUsage(db, fix)
        }
      }
      const labels = { deviceType: 'Tipo de dispositivo', brand: 'Marca', model: 'Modelo', noPin: 'Sin contraseña informada', noContact: 'Sin medio de comunicación', accessories: 'Accesorios', conditions: 'Estado del equipo', issue: 'Notas generales', isSimpleService: 'Servicio simple', advance: 'Seña', previousReceivedOn: 'Fecha de ingreso anterior', previousOrderNumber: 'Orden anterior' }
      const display = (value) => typeof value === 'boolean' ? value ? 'Sí' : 'No' : String(value ?? '').trim() || 'Sin datos'
      for (const [key, label] of Object.entries(labels)) if (key in updateData && JSON.stringify(updateData[key]) !== JSON.stringify(order[key])) editNotes.push(`${label}: ${display(order[key])} → ${display(updateData[key])}`)
      if ('pin' in updateData && updateData.pin !== order.pin) editNotes.push('PIN / contraseña actualizado')
      if ('pattern' in updateData && JSON.stringify(updateData.pattern) !== JSON.stringify(order.pattern)) editNotes.push('Patrón actualizado')
      if (editNotes.length) historyCreates.push({ status: updateData.status || order.status, at: new Date(), by: req.user.id, note: `Edición de orden · ${editNotes.join(' · ')}` })

      // Notas vía note (append a notesLog)
      if (note !== undefined && String(note).trim()) {
        const text = sentenceCase(String(note).trim())
        updateData.technicianNotes = text
      }
      // Editar notas existentes en notesLog
      const notesToEdit = []
      const notesToDelete = []
      const notesToAdd = []
      if (editNote !== undefined && editNote?.id && editNote?.text) {
        notesToEdit.push({ id: editNote.id, text: sentenceCase(String(editNote.text).trim()) })
        if (order.notes.length === 1) updateData.technicianNotes = sentenceCase(String(editNote.text).trim())
      }
      if (deleteNote !== undefined && deleteNote?.id) {
        notesToDelete.push(deleteNote.id)
        const remaining = (order.notes || []).filter((n) => n.id !== deleteNote.id)
        updateData.technicianNotes = remaining.length > 0 ? remaining[remaining.length - 1].text : ''
      }
      if (note !== undefined && String(note).trim()) {
        notesToAdd.push({ by: req.user.id, byName: req.user.name || '—', text: sentenceCase(String(note).trim()) })
      }

      if (order.isLegacy) {
        const error = intakeError({ ...order, ...updateData }, editedCustomer)
        if (error) throw Object.assign(new Error(error), { status: 400 })
      }
      await db.order.update({
        where: { id: order.id },
        data: {
          ...updateData,
          history: historyCreates.length ? { create: historyCreates } : undefined,
          notes: {
            ...(notesToEdit.length ? { update: notesToEdit.map((n) => ({ where: { id: n.id }, data: { text: n.text } })) } : {}),
            ...(notesToDelete.length ? { delete: notesToDelete.map((id) => ({ id })) } : {}),
            ...(notesToAdd.length ? { create: notesToAdd } : {}),
          },
        },
      })

      const touched = touchesEquip || fix !== undefined || price !== undefined || technicianNotes !== undefined || note !== undefined || issue !== undefined
      if (touched) {
        await audit('update', 'orders', order.id, req.user.id, `${order.orderNumber} · ${order.brand} ${order.model}: notas/presupuesto actualizados${requiresBudgetReview ? ' (requiere nuevo aviso y aprobación)' : ''}`, db)
      }
      return db.order.findUnique({ where: { id: order.id }, include: orderInclude })
    }, { useTransaction: true })
    res.json({ ok: true, order: await decorateOrder(updated) })
  } catch (e) {
    logError('Error actualizando orden:', e)
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Error al actualizar la orden.' })
  }
})

// ---------- Asignación de técnico encargado ----------
app.post('/api/orders/:id/assign', auth, async (req, res) => {
  const order = await prisma.order.findUnique({ where: { id: req.params.id }, include: orderInclude })
  if (!order) return res.status(404).json({ error: 'Orden no encontrada.' })
  if (order.deletedAt) return res.status(400).json({ error: 'La orden está eliminada.' })
  if (order.status === 'devuelto_externo') return res.status(req.user.role === 'tecnico' ? 403 : 400).json({ error: 'Recepción debe pasar el equipo al taller antes de asignar un técnico.' })
  if (order.status === 'presupuesto' && order.budgetDestination && order.budgetDestination !== 'taller') return res.status(400).json({ error: 'Este presupuesto no está destinado al taller. Recepción debe gestionar la continuación.' })
  const canAssign = ['tecnico', 'admin', 'recepcion'].includes(req.user.role)
  if (!canAssign) return res.status(403).json({ error: 'No tenés permiso para asignar un técnico.' })
  const userId = req.body?.userId || null
  if (req.user.role === 'tecnico' && (userId && userId !== req.user.id || order.assignedTo && order.assignedTo !== req.user.id)) return res.status(403).json({ error: 'Solo podés gestionar tu propia asignación.' })
  const accepting = req.body?.accept === true
  if (accepting && (req.user.role !== 'tecnico' || userId !== req.user.id || order.assignedTo !== userId || !['en_revision', 'en_reparacion', 'falta_repuestos'].includes(order.status))) return res.status(403).json({ error: 'Solo el técnico asignado puede aceptar este trabajo.' })
  if (userId) {
    const tech = await prisma.user.findFirst({ where: { id: userId, active: true, role: 'tecnico' } })
    if (!tech) return res.status(400).json({ error: 'Técnico no encontrado.' })
  }
  try {
    const updated = await commit(async (db) => {
      const locked = await db.order.updateMany({ where: { id: order.id, assignedTo: order.assignedTo, status: order.status, deletedAt: null }, data: { assignedTo: userId } })
      if (!locked.count) throw Object.assign(new Error('La asignación cambió en otro equipo.'), { status: 409 })
      const techName = userId ? (await db.user.findUnique({ where: { id: userId } }))?.name || '—' : 'sin técnico'
      await db.order.update({
        where: { id: order.id },
        data: {
          assignedTo: userId,
          ...(userId !== order.assignedTo ? { acceptedAt: null } : {}),
          ...(accepting ? { acceptedAt: order.acceptedAt || new Date() } : {}),
          history: { create: { status: order.status, at: new Date(), by: req.user.id, note: accepting ? 'Trabajo aceptado por el técnico' : `Asignado a ${techName}` } },
        },
      })
      await audit('assign', 'orders', order.id, req.user.id, `${order.orderNumber} · ${accepting ? 'aceptación' : 'asignación'}: ${userId || 'sin técnico'}`, db)
      return db.order.findUnique({ where: { id: order.id }, include: orderInclude })
    }, { useTransaction: true })
    res.json({ ok: true, order: await decorateOrder(updated) })
  } catch (error) {
    res.status(error.status || 500).json({ error: error.status ? error.message : 'Error al asignar el técnico.' })
  }
})

// ---------- Marcar / desmarcar "cliente avisado" ----------
app.post('/api/orders/:id/notified', auth, async (req, res) => {
  const order = await prisma.order.findUnique({ where: { id: req.params.id }, include: orderInclude })
  if (!order) return res.status(404).json({ error: 'Orden no encontrada.' })
  if (order.deletedAt) return res.status(400).json({ error: 'La orden está eliminada.' })
  if (!['recepcion', 'admin'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Solo recepción puede marcar al cliente como avisado.' })
  }
  const notified = !!req.body?.notified
  const versionError = quoteVersionError(order, req.body?.expected)
  if (versionError) return res.status(versionError.status).json({ error: versionError.error })
  if (notified && !['presupuesto', 'terminado'].includes(order.status)) return res.status(400).json({ error: 'Solo se puede avisar un presupuesto o un equipo listo para retirar.' })
  if (notified && order.status === 'presupuesto' && !(Number(order.price) > 0)) return res.status(400).json({ error: 'Cargá el presupuesto antes de avisar al cliente.' })
  try {
    const updated = await commit(async (db) => {
      const locked = await db.order.updateMany({ where: { id: order.id, deletedAt: null, ...budgetVersion(order) }, data: { notified: order.notified } })
      if (!locked.count) throw Object.assign(new Error('La orden cambió en otro equipo. Revisá su estado antes de registrar el aviso.'), { status: 409 })
      await db.order.update({
        where: { id: order.id },
        data: {
          notified,
          notifiedAt: notified ? new Date() : null,
          notifiedBy: notified ? req.user.id : null,
          history: { create: { status: order.status, at: new Date(), by: req.user.id, note: notified ? 'Avisado al cliente' : 'Desmarcado aviso al cliente' } },
        },
      })
      await audit('update', 'orders', order.id, req.user.id, `${order.orderNumber} · cliente ${notified ? 'marcado como avisado' : 'desmarcado como avisado'}`, db)
      return db.order.findUnique({ where: { id: order.id }, include: orderInclude })
    }, { useTransaction: true })
    res.json({ ok: true, order: await decorateOrder(updated) })
  } catch (error) {
    res.status(error.status || 500).json({ error: error.status ? error.message : 'Error al actualizar el aviso.' })
  }
})

// ---------- Marcar / desmarcar confirmación del cliente ----------
app.post('/api/orders/:id/confirm', auth, async (req, res) => {
  const order = await prisma.order.findUnique({ where: { id: req.params.id }, include: orderInclude })
  if (!order) return res.status(404).json({ error: 'Orden no encontrada.' })
  if (order.deletedAt) return res.status(400).json({ error: 'La orden está eliminada.' })
  if (!['recepcion', 'admin'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Solo recepción puede confirmar el arreglo.' })
  }
  const confirmed = !!req.body?.confirmed
  const destination = req.body?.budgetDestination ?? order.budgetDestination ?? 'taller'
  if (req.body?.budgetDestination !== undefined && (!confirmed || !BUDGET_DESTINATIONS.includes(destination) || destination === 'retiro' && order.budgetDestination !== 'retiro')) return res.status(400).json({ error: 'Continuación del presupuesto inválida.' })
  const versionError = quoteVersionError(order, req.body?.expected)
  if (versionError) return res.status(versionError.status).json({ error: versionError.error })
  if (confirmed && (order.status !== 'presupuesto' || (!order.notified && !order.noContact) || Number(order.price) <= 0)) {
    return res.status(400).json({ error: 'Cargá el presupuesto y avisá al cliente antes de confirmar el arreglo.' })
  }
  try {
    const updated = await commit(async (db) => {
      const locked = await db.order.updateMany({ where: { id: order.id, deletedAt: null, status: order.status, price: order.price, fix: order.fix, assignedTo: order.assignedTo, budgetDestination: order.budgetDestination, notified: order.notified, noContact: order.noContact, confirmed: order.confirmed, externalTech: order.externalTech, externalSentAt: order.externalSentAt, externalReturnAt: order.externalReturnAt }, data: { confirmed: order.confirmed } })
      if (!locked.count) throw Object.assign(new Error('La orden cambió en otro equipo. Revisá la respuesta antes de confirmar.'), { status: 409 })
      await db.order.update({
        where: { id: order.id },
        data: {
          confirmed,
          confirmedAt: confirmed ? new Date() : null,
          confirmedBy: confirmed ? req.user.id : null,
          ...(confirmed ? { budgetDestination: destination } : {}),
          ...(confirmed && destination === 'retiro' ? { status: 'terminado', notified: false, notifiedAt: null, notifiedBy: null } : {}),
          ...(confirmed && destination === 'externo' && isExternalAway(order) ? { status: 'en_tercero', assignedTo: null, acceptedAt: null } : {}),
          history: { create: [
            { status: order.status, at: new Date(), by: req.user.id, note: confirmed ? order.noContact ? 'Confirmado por el cliente en el local' : 'Confirmado por el cliente' : 'Desconfirmado' },
            ...(confirmed && destination !== (order.budgetDestination || 'taller') ? [{ status: order.status, at: new Date(), by: req.user.id, note: `Continuación del presupuesto: ${destination}` }] : []),
            ...(confirmed && destination === 'retiro' ? [{ status: 'terminado', at: new Date(), by: req.user.id, note: 'Presupuesto actualizado aprobado; reparación terminada, listo para retirar' }] : []),
            ...(confirmed && destination === 'externo' && isExternalAway(order) ? [{ status: 'en_tercero', at: new Date(), by: req.user.id, note: 'Nuevo presupuesto aprobado; el equipo continúa con el técnico externo actual' }] : []),
          ] },
        },
      })
      await audit('update', 'orders', order.id, req.user.id, `${order.orderNumber} · arreglo ${confirmed ? 'confirmado por el cliente' : 'desmarcado como confirmado'}`, db)
      return db.order.findUnique({ where: { id: order.id }, include: orderInclude })
    }, { useTransaction: true })
    res.json({ ok: true, order: await decorateOrder(updated) })
  } catch (error) {
    res.status(error.status || 500).json({ error: error.status ? error.message : 'Error al confirmar el arreglo.' })
  }
})

// ---------- Etiqueta ZPL ----------
app.post('/api/orders/:id/label', auth, receptionOnly, async (req, res) => {
  const order = await prisma.order.findUnique({ where: { id: req.params.id } })
  if (!order || order.deletedAt) return res.status(404).json({ error: 'Orden no encontrada.' })
  const customer = await prisma.customer.findUnique({ where: { id: order.customerId } })
  const result = await sendLabel(order, customer, await getPrintConfig())
  res.status(result.ok ? 200 : 502).json({ ok: result.ok, status: result.ok ? 'submitted' : undefined, error: result.error })
})

// ---------- Configuración (solo admin) ----------
app.get('/api/config', auth, adminOnly, async (req, res) => {
  res.json({ config: (await loadConfigValue('main')) || {} })
})

app.post('/api/config', auth, adminOnly, async (req, res) => {
  const { revisionFee } = req.body || {}
  try {
    await commit(async () => {
      const current = (await loadConfigValue('main')) || {}
      if (revisionFee !== undefined) current.revisionFee = Math.max(0, Number(revisionFee) || 0)
      await upsertConfig('main', current)
      await audit('update', 'config', null, req.user.id, 'Configuración actualizada')
    })
    res.json({ ok: true })
  } catch {
    res.status(500).json({ error: 'Error al guardar la configuración.' })
  }
})

// ---------- Usuarios (solo admin) ----------
app.post('/api/users', auth, adminOnly, async (req, res) => {
  const { name, password, role } = req.body || {}
  if (!name || !name.trim()) return res.status(400).json({ error: 'El nombre es obligatorio.' })
  const validation = passwordError(password)
  if (validation) return res.status(400).json({ error: validation })
  if (!['admin', 'tecnico', 'recepcion'].includes(role)) {
    return res.status(400).json({ error: 'Rol inválido.' })
  }
  const id = uid()
  try {
    const hash = await bcrypt.hash(password, 10)
    const user = await commit(async () => {
      const created = await prisma.user.create({
        data: {
          id,
          name: titleCase(name),
          password: hash,
          role,
          active: true,
        },
      })
      await audit('create', 'users', id, req.user.id, `Alta de usuario ${titleCase(name)} (${role})`)
      return created
    })
    res.json({ ok: true, id, user: publicUser(user) })
  } catch {
    res.status(500).json({ error: 'Error al crear el usuario.' })
  }
})

app.put('/api/users/:id', auth, adminOnly, async (req, res) => {
  const { name, password } = req.body || {}
  if (Object.keys(req.body || {}).some((key) => !['name', 'password'].includes(key))) return res.status(400).json({ error: 'Datos del perfil inválidos.' })
  if (name === undefined && password === undefined) return res.status(400).json({ error: 'Ingresá los cambios del perfil.' })
  if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > 200)) return res.status(400).json({ error: 'Ingresá un nombre de hasta 200 caracteres.' })
  if (password !== undefined) {
    const validation = passwordError(password)
    if (validation) return res.status(400).json({ error: validation })
  }
  const target = await prisma.user.findUnique({ where: { id: req.params.id } })
  if (!target) return res.status(404).json({ error: 'Usuario no encontrado.' })
  const changes = {}
  const details = []
  if (name !== undefined && titleCase(name) !== target.name) { changes.name = titleCase(name); details.push(`Nombre: ${target.name} → ${changes.name}`) }
  if (password !== undefined) { changes.password = await bcrypt.hash(password, 12); details.push('Contraseña actualizada') }
  const updated = Object.keys(changes).length ? await commit(async (db) => {
    const updated = await db.user.update({ where: { id: target.id }, data: changes })
    await audit('update', 'users', target.id, req.user.id, `Perfil ${target.name} · ${details.join(' · ')}`, db)
    return updated
  }, { useTransaction: true }) : target
  res.json({ ok: true, user: publicUser(updated) })
})

app.post('/api/users/:id/toggle', auth, adminOnly, async (req, res) => {
  const target = await prisma.user.findUnique({ where: { id: req.params.id } })
  if (!target) return res.status(404).json({ error: 'Usuario no encontrado.' })
  if (target.id === req.user.id) {
    return res.status(400).json({ error: 'No podés desactivar tu propio usuario.' })
  }
  try {
    const active = await commit(async () => {
      await prisma.user.update({ where: { id: req.params.id }, data: { active: !target.active } })
      await audit('toggle', 'users', target.id, req.user.id, `Usuario ${target.name} ${!target.active ? 'activado' : 'desactivado'}`)
      return !target.active
    })
    res.json({ ok: true, active })
  } catch {
    res.status(500).json({ error: 'Error al cambiar el estado del usuario.' })
  }
})

// ---------- Auditoría (solo admin) ----------
app.get('/api/audit', auth, adminOnly, async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page) || 1)
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 50))
  const total = await prisma.auditLog.count()
  const logs = await prisma.auditLog.findMany({
    orderBy: { timestamp: 'desc' },
    skip: (page - 1) * limit,
    take: limit,
    include: { user: userRef },
  })
  const mapped = logs.map((l) => ({ ...l, userName: l.user?.name || '—' }))
  return res.json({ logs: mapped, total, page, pages: Math.max(1, Math.ceil(total / limit)) })
})

// ---------- Actividad (línea de tiempo, para todos) ----------
app.get('/api/actividad', auth, async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page) || 1)
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 50))
  const total = await prisma.auditLog.count()
  const logs = await prisma.auditLog.findMany({
    orderBy: { timestamp: 'desc' },
    skip: (page - 1) * limit,
    take: limit,
    include: { user: userRef },
  })
  const mapped = logs.map((l) => ({ ...l, userName: l.user?.name || '—' }))
  return res.json({ logs: mapped, total, page, pages: Math.max(1, Math.ceil(total / limit)) })
})

// ---------- Métricas para administración y recepción ----------
app.get('/api/metrics', auth, receptionOnly, async (req, res) => {
  const orders = await prisma.order.findMany({
    where: { deletedAt: null },
    include: { history: { where: { status: 'entregado' }, select: { at: true } } },
  })
  const today = todayISO()

  const startOfWeek = toISODate(new Date(now().getFullYear(), now().getMonth(), now().getDate() - ((now().getDay() + 6) % 7)))
  const startOfMonth = toISODate(new Date(now().getFullYear(), now().getMonth(), 1))
  const sumPrice = (list) => list.reduce((acc, o) => acc + (o.rejectedCharge ?? (Number(o.price) || 0)), 0)
  const dateOf = businessDate
  const createdAtDate = (o) => businessDate(o.createdAt)
  const intakeOrders = orders.filter((order) => !order.isLegacy)
  // El reingreso por garantía reutiliza la orden: el ingreso se cuenta en la primera entrega, no en la reentrega.
  const deliveredDate = new Map(orders.map((o) => [o.id, o.history?.length
    ? o.history.reduce((first, entry) => entry.at < first ? entry.at : first, o.history[0].at)
    : o.deliveredAt]))
  const incomeBetween = (from, to) => sumPrice(orders.filter((o) => {
    const date = dateOf(deliveredDate.get(o.id))
    return date && date >= from && date <= to
  }))

  const income = {
    today: incomeBetween(today, today),
    week: incomeBetween(startOfWeek, today),
    month: incomeBetween(startOfMonth, today),
  }

  const users = await prisma.user.findMany()
  const techNames = new Map(users.map((u) => [u.id, u.name]))
  const byTech = new Map()
  for (const o of orders) {
    if (!o.deliveredAt || !o.repairedBy || o.isLegacy) continue
    const entry = byTech.get(o.repairedBy) || { totalDays: 0, totalHours: 0, count: 0 }
    entry.totalDays += Math.max(0, daysBetween(createdAtDate(o), dateOf(o.deliveredAt)))
    entry.totalHours += Math.max(0, (new Date(o.deliveredAt) - new Date(o.createdAt)) / 3600000)
    entry.count += 1
    byTech.set(o.repairedBy, entry)
  }
  const avgRepairDaysByTech = [...byTech.entries()]
    .map(([id, e]) => ({ technicianId: id, name: techNames.get(id) || '—', count: e.count, avgDays: e.count ? +(e.totalDays / e.count).toFixed(1) : 0 }))
    .sort((a, b) => b.count - a.count)
  const avgRepairHoursByTech = [...byTech.entries()]
    .map(([id, e]) => ({ technicianId: id, name: techNames.get(id) || '—', count: e.count, avgHours: e.count ? +(e.totalHours / e.count).toFixed(1) : 0 }))
    .sort((a, b) => b.count - a.count)

  const deliveredByDay = []
  for (let i = 6; i >= 0; i -= 1) {
    const date = addDays(today, -i)
    deliveredByDay.push({ date, count: orders.filter((o) => dateOf(o.deliveredAt) === date).length })
  }

  const top = (key) => {
    const counts = new Map()
    for (const o of orders) {
      const v = o[key]
      if (!v) continue
      counts.set(v, (counts.get(v) || 0) + 1)
    }
    return [...counts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 5)
  }

  const devicesByPeriod = (() => {
    const days = deliveredByDay.map(({ date }) => ({ date, label: formatDateLabel(date), count: intakeOrders.filter(o => createdAtDate(o) === date).length }))
    const weeks = []
    for (let i = 7; i >= 0; i -= 1) {
      const from = addDays(startOfWeek, -7 * i)
      const to = addDays(from, 6)
      weeks.push({ label: `${formatDateLabel(from)} - ${formatDateLabel(to)}`, count: intakeOrders.filter((o) => createdAtDate(o) >= from && createdAtDate(o) <= to).length })
    }
    const months = []
    for (let i = 5; i >= 0; i -= 1) {
      const first = new Date(now().getFullYear(), now().getMonth() - i, 1)
      const from = toISODate(first)
      const to = toISODate(new Date(first.getFullYear(), first.getMonth() + 1, 0))
      months.push({ label: from.slice(0, 7), count: intakeOrders.filter((o) => createdAtDate(o) >= from && createdAtDate(o) <= to).length })
    }
    return { days, weeks, months }
  })()

  function now() { return new Date() }

  return res.json({
    income,
    avgRepairDaysByTech,
    avgRepairHoursByTech,
    deliveredByDay,
    devicesByPeriod,
    topBrands: top('brand'),
    topModels: top('model'),
    totals: {
      deliveredMonth: orders.filter((o) => dateOf(o.deliveredAt) >= startOfMonth && dateOf(o.deliveredAt) <= today).length,
      activeOrders: orders.filter((o) => o.status !== 'entregado').length,
    },
  })
})

app.get('/api/backups/destination', auth, adminOnly, async (_req, res) => {
  try { res.json(await getBackupDestination()) }
  catch { res.status(500).json({ error: 'No se pudo cargar la carpeta de respaldos.' }) }
})

app.get('/api/backups/folders', auth, adminOnly, async (req, res) => {
  try { res.json(await browseBackupFolders(req.query.path ?? '')) }
  catch (error) { res.status(error.status || 500).json({ error: error.status ? error.message : 'No se pudo abrir la carpeta.' }) }
})

app.put('/api/backups/destination', auth, adminOnly, async (req, res) => {
  try {
    const result = await prepareBackupDestination(req.body?.directory)
    await commit(async (db) => {
      await db.config.upsert({ where: { key: 'backup-destination' }, create: { key: 'backup-destination', value: { directory: result.directory } }, update: { value: { directory: result.directory } } })
      await audit('update', 'config', 'backup-destination', req.user.id, `Carpeta de respaldos: ${result.directory}`, db)
    })
    res.json({ ok: true, ...result })
  } catch (error) { res.status(error.status || 500).json({ error: error.status ? error.message : 'No se pudo guardar la carpeta de respaldos.' }) }
})

app.get('/api/backups', auth, adminOnly, async (req, res) => {
  try { res.json({ backups: listBackups(), status: await getBackupStatus() }) }
  catch { res.status(500).json({ error: 'No se pudo consultar el estado de los respaldos.' }) }
})

app.get('/api/backups/:name/download', auth, adminOnly, (req, res) => {
  const name = decodeURIComponent(req.params.name)
  if (!isValidBackupName(name)) return res.status(400).json({ error: 'Nombre de copia inválido.' })
  const full = path.join(BACKUP_DIR, name)
  if (!fs.existsSync(full)) return res.status(404).json({ error: 'Copia no encontrada.' })
  res.download(full, name)
})

app.post('/api/backups', auth, adminOnly, async (req, res) => {
  try {
    const name = await createBackup()
    if (!name) return res.status(400).json({ error: 'No se pudo crear la copia de seguridad.' })
    res.json({ ok: true, name, status: await getBackupStatus() })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/api/backups/:name/restore', auth, adminOnly, async (req, res) => {
  try {
    const name = decodeURIComponent(req.params.name)
    const found = listBackups().find((b) => b.name === name)
    if (!found) return res.status(404).json({ error: 'Copia no encontrada.' })
    const safetyBackup = await createBackup({ preserve: name })
    if (!safetyBackup) return res.status(503).json({ error: 'No se pudo respaldar el estado actual. Se canceló la restauración.' })
    await restoreBackup(name)
    res.json({ ok: true })
  } catch (e) {
    res.status(400).json({ error: e.message })
  }
})

registerTrashRoutes(app, { prisma, auth, adminOnly, commit, audit })
registerOrderPhotoRoutes(app, { prisma, auth, commit, audit })
registerPrintRoutes(app, { auth, adminOnly, receptionOnly, commit })

// ---------- 404 para la API ----------
app.use('/api', (req, res) => res.status(404).json({ error: 'Ruta no encontrada.' }))

// ---------- Sirve el frontend compilado (si existe dist/) ----------
const dist = path.join(__dirname, '..', 'dist')
if (fs.existsSync(dist)) {
  app.use(express.static(dist))
  app.use((req, res, next) => {
    if (req.path.startsWith('/api')) return next()
    res.sendFile(path.join(dist, 'index.html'))
  })
}

// ---------- Manejador de errores ----------
app.use((err, req, res, next) => {
  logError('Error en la API:', err)
  if (res.headersSent) return next(err)
  const status = [400, 409, 413].includes(err.status) ? err.status : 500
  res.status(status).json({ error: status === 400 ? 'Solicitud inválida.' : status === 409 ? err.message : status === 413 ? 'La solicitud es demasiado grande.' : 'Error interno del servidor.' })
})

// Arranca backups automáticos en background.
export async function startServer() {
  if (NODE_ENV === 'production') backupKey(BACKUP_ENCRYPTION_KEY)
  await seedIfEmpty()
  scheduleBackups()
  notifications.start()
  notificationsStarted = true
  const host = process.env.HOST || '0.0.0.0'
  const server = app.listen(PORT, host, () => {
    console.log(`Servidor de servicio técnico corriendo en http://${host}:${PORT}`)
  })
  const shutdown = async () => {
    notificationsStarted = false
    await notifications.stop()
    for (const client of eventClients) client.end()
    await new Promise((resolve) => { server.close(resolve); setTimeout(resolve, 20000).unref() })
    const { closeBrowser } = await import('./pdf/puppeteerPdf.js')
    await closeBrowser()
    await prisma.$disconnect()
    process.exit(0)
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
  if (process.platform === 'win32' && process.env.SERVICE_CONTROL_PIPE && process.env.SERVICE_CONTROL_TOKEN) {
    const control = net.createServer((socket) => {
      socket.setTimeout(3000, () => socket.destroy())
      let message = ''
      socket.on('error', () => {})
      socket.on('data', async (chunk) => {
        message += chunk
        if (message.length > 4096) return socket.destroy()
        if (!message.includes('\n')) return
        try {
          const request = JSON.parse(message)
          if (request.token !== process.env.SERVICE_CONTROL_TOKEN || !['status', 'maintenance', 'resume', 'shutdown', 'printers'].includes(request.command)) return socket.end('{"ok":false}\n')
          if (request.command === 'printers') {
            socket.setTimeout(75000)
            const result = await listPrinters()
            return socket.end(JSON.stringify(result) + '\n')
          }
          if (request.command === 'maintenance') {
            socket.setTimeout(35000)
            maintenanceMode = true
            const deadline = Date.now() + 30000
            while (activeMutations && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100))
            if (activeMutations) {
              maintenanceMode = false
              return socket.end(JSON.stringify({ ok: false, error: 'Hay operaciones en curso. Esperá a que terminen y volvé a intentar.' }) + '\n')
            }
          }
          if (request.command === 'resume') maintenanceMode = false
          socket.end('{"ok":true}\n')
          if (request.command === 'shutdown') { control.close(); shutdown() }
        } catch { socket.destroy() }
      })
    })
    control.on('error', (error) => { logError('Error en el control del servicio:', error); shutdown() })
    control.listen(process.env.SERVICE_CONTROL_PIPE)
  }
  if (process.env.VERIFICATION_INSTANCE && process.send) {
    process.on('message', (message) => { if (message === 'verification-shutdown') shutdown() })
  }
  return server
}

if (process.argv[1] && path.resolve(process.argv[1]) === __file) await startServer()
