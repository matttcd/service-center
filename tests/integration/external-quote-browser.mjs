import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import express from '../../server/node_modules/express/index.js'
import puppeteer from '../../server/node_modules/puppeteer/lib/puppeteer/puppeteer.js'
import { planExternalReturn } from '../../server/external-return.js'

const user = { id: 'counter-test', name: 'Recepción de prueba', role: 'recepcion' }
const customer = { id: 'customer-test', fullName: 'Cliente de prueba', dni: '30123456', phone: '1100000000', address: 'Pruebas' }
const order = { id: 'quote-test', orderNumber: 'OS9001', customerId: customer.id, customerName: customer.fullName, deviceType: 'Celular', brand: 'Xiaomi', model: 'Redmi 13c', status: 'presupuesto', diagnosisType: 'visible', fix: 'Placa', price: 0, advance: 5000, assignedTo: 'tech-test', assignedToName: 'Técnico de prueba', acceptedAt: new Date().toISOString(), noPin: true, noContact: false, accessories: 'Sin accesorios', conditions: 'Apagado', issue: 'Revisar placa', notified: false, confirmed: false, budgetDestination: 'taller', notesLog: [], sparePartsLog: [], history: [] }
const catalog = { brands: [], models: [], fixes: ['Placa', 'Batería'], externalTechnicians: ['Elias'] }
const sends = [], returns = [], errors = []
const app = express()
app.use(express.json())
app.get('/api/bootstrap', (_req, res) => res.json({ orders: [order], customers: [customer], users: [user], technicians: [], config: {}, catalog }))
app.get('/api/catalog', (_req, res) => res.json(catalog))
app.get('/api/events', (_req, res) => res.status(204).end())
app.get('/api/orders/:id', (_req, res) => res.json({ order }))
app.get('/api/orders', (_req, res) => res.json({ orders: [order], total: 1 }))
app.post('/api/orders/:id/status', (req, res) => {
  sends.push(req.body)
  assert.equal(req.body.status, 'en_tercero')
  Object.assign(order, { status: 'en_tercero', assignedTo: null, assignedToName: '', acceptedAt: null, price: 0, budgetDestination: 'externo', notified: false, confirmed: false, externalTech: req.body.externalTech || '', externalSentAt: req.body.externalTech ? new Date().toISOString() : null, externalReturnAt: null })
  res.json({ order })
})
app.post('/api/orders/:id/external-return', (req, res) => {
  returns.push(req.body)
  const { data, note } = planExternalReturn(order, req.body, user.id)
  Object.assign(order, data)
  order.history.push({ status: order.status, note, at: new Date().toISOString(), by: user.id })
  res.json({ order })
})
app.use(express.static(path.resolve('dist')))
app.get('*', (_req, res) => res.sendFile(path.resolve('dist/index.html')))
const server = app.listen(0, '127.0.0.1')
await new Promise(resolve => server.once('listening', resolve))
let browser
try {
  browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror', error => errors.push(error.message))
  await page.evaluateOnNewDocument(user => localStorage.setItem('service_session_v1', JSON.stringify({ token: 'test.eyJleHAiOjQwMDAwMDAwMDB9.test', user })), user)
  await page.setViewport({ width: 1440, height: 900 })
  await page.goto(`http://127.0.0.1:${server.address().port}/ordenes/${order.id}`, { waitUntil: 'networkidle0' })
  const click = async (text, root = 'body') => {
    await page.waitForFunction((text, root) => [...document.querySelectorAll(`${root} button`)].some(button => button.textContent.trim() === text && !button.disabled && button.getClientRects().length), {}, text, root)
    await page.evaluate((text, root) => [...document.querySelectorAll(`${root} button`)].find(button => button.textContent.trim() === text && !button.disabled && button.getClientRects().length).click(), text, root)
  }
  await click('Acciones')
  await click('Enviar a externo para presupuestar', '[role=menu]')
  await page.waitForSelector('[role=dialog]')
  assert.match(await page.$eval('[role=dialog]', node => node.textContent), /sin autorizar la reparación/)
  assert.equal(sends.length, 0, 'La confirmación no puede enviar por sí sola.')
  fs.mkdirSync('test-results/external-quote', { recursive: true })
  await page.screenshot({ path: 'test-results/external-quote/desktop.png' })
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  await page.waitForSelector('.ws-standalone')
  await click('Acciones')
  await click('Enviar a externo para presupuestar', '[role=menu]')
  await page.waitForSelector('[role=dialog]')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'La confirmación debe caber en el teléfono.')
  await page.screenshot({ path: 'test-results/external-quote/mobile.png' })
  await click('Confirmar', '[role=dialog]')
  await page.waitForSelector('[role=dialog]', { hidden: true })
  assert.equal(sends.length, 1)
  assert.equal(sends[0].expected.confirmed, false)
  assert.equal(sends[0].expected.status, 'presupuesto')
  assert.equal(order.externalSentAt, null)
  await click('Asignar técnico externo', '.ws-footer')
  await page.waitForSelector('[role=dialog] select')
  assert.match(await page.$eval('[role=dialog]', node => node.textContent), /revisión y presupuesto/)
  await page.select('[role=dialog] select', 'Elias')
  await click('Confirmar envío', '[role=dialog]')
  await page.waitForSelector('[role=dialog]', { hidden: true })
  assert.equal(sends.length, 2)
  assert.equal(sends[1].externalTech, 'Elias')
  assert.equal(sends[1].expected.status, 'en_tercero')
  assert.equal(order.confirmed, false)
  await click('Registrar regreso', '.ws-footer')
  await click('Confirmar', '[role=dialog]')
  await page.waitForSelector('[role=dialog]', { hidden: true })
  assert.equal(order.status, 'devuelto_externo')
  await click('Elegir siguiente paso', '.ws-footer')
  await page.waitForSelector('[role=dialog] select')
  await page.select('[role=dialog] select', 'budget')
  await page.$eval('[role=dialog]', node => [...node.querySelectorAll('label')].find(label => label.textContent.startsWith('Nuevo presupuesto')).querySelector('input').select())
  await page.keyboard.type('65000')
  await click('Guardar siguiente paso', '[role=dialog]')
  await page.waitForSelector('[role=dialog]', { hidden: true })
  assert.equal(returns.length, 2)
  assert.equal(returns[1].price, 65000)
  assert.equal(order.status, 'presupuesto')
  assert.equal(order.notified, false)
  assert.equal(order.confirmed, false)
  assert.equal(order.advance, 5000)
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ verified: true, quoteDispatch: true, mobileConfirmation: true, explicitExternalSelection: true, editableReturnBudget: 65000, approvalPending: true, browserErrors: errors }))
} catch (error) {
  if (browser) {
    const pages = await browser.pages(), page = pages.at(-1)
    await page.screenshot({ path: 'test-results/external-quote/failure.png' })
    console.log(JSON.stringify({ sends, returns, footer: await page.$eval('.ws-footer', node => node.textContent).catch(() => ''), dialogs: await page.$$eval('[role=dialog]', nodes => nodes.map(node => node.textContent)) }))
  }
  throw error
} finally {
  if (browser) await browser.close()
  await new Promise(resolve => server.close(resolve))
}
