import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import puppeteer from '../../server/node_modules/puppeteer/lib/puppeteer/puppeteer.js'
import { prisma } from '../../server/db.js'
import { budgetVersion, receptionQueue } from '../../shared/order-workspace.js'

const base = process.env.VERIFY_URL, ui = process.env.UI_URL
assert.equal(base, 'http://127.0.0.1:8183'); assert.equal(ui, 'http://127.0.0.1:5176')
assert.equal(new URL(process.env.DATABASE_URL).pathname, '/service_center_verify_usability')
assert.equal((await fetch(base + '/api/health').then(r => r.json())).verification, 'service-center-isolated-tests')
const admin = (await fetch(base + '/api/auth/profiles').then(r => r.json())).profiles.find(user => user.role === 'admin')
const loginResponse = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profileId: admin.id, password: process.env.INITIAL_ADMIN_PASSWORD }) })
assert.equal(loginResponse.status, 200)
const login = await loginResponse.json(), prefix = 'external-pending-' + randomUUID()
const customerId = prefix + '-customer', orders = [], output = path.resolve('test-results/usability')
const headers = { Authorization: 'Bearer ' + login.token, 'Content-Type': 'application/json' }
const api = async (route, method = 'GET', body, expected = 200) => {
  const response = await fetch(base + '/api' + route, { method, headers, body: body ? JSON.stringify(body) : undefined })
  const data = await response.json(); assert.equal(response.status, expected, JSON.stringify(data)); return data
}
const oldExternals = (await api('/bootstrap')).catalog.externalTechnicians || []
const create = async (patch = {}) => {
  const order = await prisma.order.create({ data: {
    id: prefix + '-' + orders.length, orderNumber: prefix + '-OS' + orders.length, customerId,
    brand: 'Asus', model: 'Vivobook 16x prueba', deviceType: 'Notebook / PC', diagnosisType: 'visible',
    status: 'recibido', fix: 'Módulo', price: 45000, issue: 'Verificación de derivación externa', conditions: 'Sin observaciones', accessories: 'Sin accesorios', noPin: true,
    ...patch,
  } })
  orders.push(order.id); return order
}
let browser
try {
  await prisma.customer.create({ data: { id: customerId, fullName: 'Cliente de prueba externo', dni: '39000090', address: 'Calle prueba', phone: '1100000000' } })
  await api('/catalog/lists', 'PUT', { externalTechnicians: ['Laboratorio Sur'] })
  const original = await create()
  browser = await puppeteer.launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH, headless: true, args: ['--no-sandbox'] })
  const page = await browser.newPage(), errors = []
  page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(15000)
  await page.evaluateOnNewDocument(({ session, origin }) => { if (location.origin === origin) localStorage.setItem('service_session_v1', JSON.stringify(session)) }, { session: login, origin: ui })
  const click = async (label, root = 'body') => {
    await page.waitForFunction((label, root) => [...document.querySelectorAll(root + ' button')].some(node => node.getClientRects().length && !node.disabled && node.textContent.trim() === label), {}, label, root)
    const button = await page.evaluateHandle((label, root) => [...document.querySelectorAll(root + ' button')].find(node => node.getClientRects().length && !node.disabled && node.textContent.trim() === label), label, root)
    await button.asElement().click(); await button.dispose()
  }
  const save = async (label, root, route) => {
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api' + route && ['POST', 'PUT'].includes(r.request().method()))
    await click(label, root); const saved = await response; const data = await saved.json(); assert.equal(saved.status(), 200, JSON.stringify(data)); return data.order
  }
  await page.setViewport({ width: 1600, height: 900 })
  await page.goto(ui + '/ordenes/' + original.id, { waitUntil: 'domcontentloaded' }); await page.waitForSelector('.ws-sheet')
  await click('Acciones'); const pending = await save('Enviar a tercero', '[role=menu]', `/orders/${original.id}/status`)
  assert.equal(pending.status, 'en_tercero'); assert.equal(pending.externalTech, ''); assert.equal(pending.externalSentAt, null); assert.equal(pending.externalReturnAt, null)
  assert.equal(await page.$('[role=dialog]'), null)
  await page.waitForFunction(() => document.querySelector('.ws-footer').textContent.includes('Asignar técnico externo'))
  await page.goto(ui + '/recepcion', { waitUntil: 'domcontentloaded' }); await page.waitForSelector('#queue-externos'); await page.click('#queue-externos')
  await page.waitForSelector(`[data-order-id="${original.id}"]`); await page.click(`[data-order-id="${original.id}"]`)
  await click('Asignar técnico externo', '.ws-footer'); await page.waitForSelector('[role=dialog] select')
  assert.ok(!(await page.$('[name=external-result]')), 'Una derivación pendiente no ofrece registrar un regreso.')
  await page.setViewport({ width: 390, height: 844 })
  assert.ok(Math.abs(await page.$eval('[role=dialog]', node => node.getBoundingClientRect().height) - 844) < 2)
  fs.mkdirSync(output, { recursive: true }); await page.screenshot({ path: path.join(output, 'externo-pendiente-390.png') })
  await page.select('[role=dialog] select', 'Laboratorio Sur')
  const sent = await save('Confirmar envío', '[role=dialog]', `/orders/${original.id}/status`)
  assert.equal(sent.externalTech, 'Laboratorio Sur'); assert.ok(sent.externalSentAt); assert.equal(sent.externalReturnAt, null)
  assert.equal((await api(`/orders/${original.id}/status`, 'POST', { status: 'en_tercero', externalTech: 'Otro' }, 400)).error.includes('No se puede'), true)
  console.log('✓ Enviar a tercero deriva sin asignación; Externos permite elegir el técnico y registrar el envío después.')

  const quote = (await api(`/orders/${original.id}`, 'PUT', { price: 65000, expected: { status: sent.status, price: sent.price } })).order
  assert.equal(quote.status, 'presupuesto'); assert.equal(receptionQueue(quote), 'avisar'); assert.equal(quote.externalSentAt, sent.externalSentAt)
  let current = (await api(`/orders/${original.id}/notified`, 'POST', { notified: true, expected: budgetVersion(quote) })).order
  current = (await api(`/orders/${original.id}/confirm`, 'POST', { confirmed: true, expected: budgetVersion(current) })).order
  assert.equal(current.status, 'en_tercero'); assert.equal(current.externalTech, sent.externalTech); assert.equal(current.externalSentAt, sent.externalSentAt)
  await api(`/orders/${original.id}/external-return`, 'POST', { decision: 'receive' })
  assert.equal((await api(`/orders/${original.id}/external-return`, 'POST', { decision: 'pickup', repaired: true })).order.status, 'terminado')
  const returning = await create({ status: 'en_tercero', externalTech: 'Laboratorio Sur', externalSentAt: new Date(), externalReturnAt: null })
  await api(`/orders/${returning.id}`, 'PUT', { price: 65000 })
  await page.goto(ui + '/ordenes/' + returning.id, { waitUntil: 'domcontentloaded' }); await page.waitForSelector('.ws-sheet')
  await click('Acciones'); await click('Registrar regreso de externo', '[role=menu]')
  await save('Confirmar', '[role=dialog]', `/orders/${returning.id}/external-return`)
  await click('Elegir siguiente paso', '.ws-footer')
  await page.waitForSelector('[role=dialog] select'); await page.select('[role=dialog] select', 'pickup')
  await page.waitForSelector('[role=dialog] input[name=external-result]'); await page.click('[role=dialog] input[name=external-result]')
  const returnedQuote = await save('Guardar siguiente paso', '[role=dialog]', `/orders/${returning.id}/external-return`)
  assert.equal(returnedQuote.status, 'presupuesto'); assert.equal(returnedQuote.confirmed, false); assert.equal(returnedQuote.budgetDestination, 'retiro'); assert.ok(returnedQuote.externalReturnAt)
  for (const status of ['recibido', 'en_revision', 'en_reparacion', 'falta_repuestos', 'presupuesto', 'terminado', 'devuelto_externo']) {
    const order = await create({ status, notified: true, confirmed: true })
    const updated = (await api(`/orders/${order.id}`, 'PUT', { price: 70000 })).order
    assert.equal(receptionQueue(updated), 'avisar', status); assert.equal(updated.confirmed, false); assert.equal(updated.notifiedAt, null)
  }
  const noContact = await create({ noContact: true })
  assert.equal(receptionQueue((await api(`/orders/${noContact.id}`, 'PUT', { price: 70000 })).order), 'respuesta')
  const emptyQuote = await create()
  assert.equal(receptionQueue((await api(`/orders/${emptyQuote.id}`, 'PUT', { price: 0 })).order), 'presupuestar')
  const legacy = await create({ isLegacy: true, status: 'terminado', notified: true })
  assert.equal((await api(`/orders/${legacy.id}`, 'PUT', { price: 70000 })).order.status, 'terminado')
  const simple = await create({ isSimpleService: true })
  let simpleQuote = (await api(`/orders/${simple.id}`, 'PUT', { price: 70000 })).order
  assert.equal(receptionQueue(simpleQuote), 'avisar')
  simpleQuote = (await api(`/orders/${simple.id}/notified`, 'POST', { notified: true })).order
  simpleQuote = (await api(`/orders/${simple.id}/confirm`, 'POST', { confirmed: true })).order
  assert.equal(receptionQueue(simpleQuote), 'simples')
  assert.equal((await api(`/orders/${simple.id}/status`, 'POST', { status: 'terminado' })).order.status, 'terminado')
  const cancel = await create()
  await api(`/orders/${cancel.id}/status`, 'POST', { status: 'en_tercero' })
  await api(`/orders/${cancel.id}/external-return`, 'POST', { repaired: true }, 400)
  const cancelled = (await api(`/orders/${cancel.id}/status`, 'POST', { status: 'recibido', cancelExternal: true })).order
  assert.equal(cancelled.status, 'recibido'); assert.equal(cancelled.externalReturnAt, null)
  const actualCancel = await create({ status: 'en_tercero', externalTech: 'Laboratorio Sur', externalSentAt: new Date() })
  const cancelledSent = (await api(`/orders/${actualCancel.id}/status`, 'POST', { status: 'recibido', cancelExternal: true })).order
  assert.equal(cancelledSent.externalSentAt, null); assert.equal(cancelledSent.externalTech, '')
  let cancelledQuote = (await api(`/orders/${actualCancel.id}`, 'PUT', { price: 70000 })).order
  cancelledQuote = (await api(`/orders/${actualCancel.id}/notified`, 'POST', { notified: true })).order
  cancelledQuote = (await api(`/orders/${actualCancel.id}/confirm`, 'POST', { confirmed: true, budgetDestination: 'externo' })).order
  assert.equal(cancelledQuote.status, 'presupuesto'); assert.equal(cancelledQuote.externalSentAt, null)
  assert.deepEqual(errors, [])
  console.log('✓ Presupuestos modificados vuelven a Avisar; sin comunicación queda en Respuesta y se conserva la ubicación externa real.')
  console.log('✓ Cancelación pendiente sin regreso ficticio, saldo anterior y finalización del servicio simple verificados.')
} catch (error) {
  if (browser) { const pages = await browser.pages(); await pages.at(-1)?.screenshot({ path: path.join(output, 'externo-pendiente-fallo.png') }).catch(() => {}) }
  throw error
} finally {
  await browser?.close()
  await api('/catalog/lists', 'PUT', { externalTechnicians: oldExternals })
  await prisma.order.deleteMany({ where: { customerId } }); await prisma.customer.deleteMany({ where: { id: customerId } }); await prisma.$disconnect()
}
