import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import express from '../../server/node_modules/express/index.js'
import puppeteer from '../../server/node_modules/puppeteer/lib/puppeteer/puppeteer.js'

const user = { id: 'admin', name: 'Admin de prueba', role: 'admin' }
const technician = { id: 'tech', name: 'Miguel', role: 'tecnico', active: true }
const customer = { id: 'customer', fullName: 'Cliente de prueba', phone: '1112345678', dni: '30123456' }
const assigned = { id: 'assigned', orderNumber: 'OS1001', customerId: customer.id, brand: 'Samsung', model: 'A15', status: 'en_reparacion', assignedTo: technician.id, assignedToName: technician.name, price: 45000, advance: 0, fix: 'Módulo', noPin: true, diagnosisType: 'visible', history: [] }
const unassigned = { ...assigned, id: 'available', orderNumber: 'OS1002', model: 'A24', status: 'recibido', assignedTo: null, assignedToName: null }
const orders = [assigned, unassigned], jobs = [], errors = [], selectedFolder = 'C:\\Google Drive'
let destination = { directory: '', destination: '' }, copiesCreated = 0, pdf
const app = express()
app.use(express.json())
app.get('/api/bootstrap', (_req, res) => res.json({ orders, customers: [customer], users: [user, technician], technicians: [technician], config: {}, catalog: { brands: [], models: [], fixes: ['Módulo'], externalTechnicians: [] } }))
app.get('/api/orders', (_req, res) => res.json({ orders, total: orders.length }))
app.get('/api/orders/:id', (req, res) => res.json({ order: orders.find(order => order.id === req.params.id) }))
app.get('/api/actividad', (_req, res) => res.json({ logs: [] }))
app.get('/api/metrics', (_req, res) => res.json({}))
app.get('/api/events', (_req, res) => res.status(204).end())
app.get('/api/printers', (_req, res) => res.json({ printers: ['A4 de prueba'] }))
app.get(['/api/orders/:id/pdf', '/api/order-template/pdf'], (_req, res) => res.type('application/pdf').send(pdf))
app.post(['/api/orders/:id/print', '/api/order-template/print'], (req, res) => { jobs.push({ id: req.params.id || null, ...req.body }); res.json({ ok: true }) })
app.post('/api/orders/:id/status', (req, res) => {
  assert.deepEqual(req.body, { status: 'en_revision' })
  Object.assign(assigned, { status: 'en_revision', confirmed: false, notified: false })
  res.json({ order: assigned })
})
app.get('/api/backups/destination', (_req, res) => res.json(destination))
app.put('/api/backups/destination', (req, res) => {
  assert.equal(req.body.directory, selectedFolder)
  destination = { directory: selectedFolder, destination: selectedFolder + '\\ServiceCenter' }
  res.json({ ok: true, ...destination })
})
app.get('/api/backups/folders', (req, res) => {
  if (!req.query.path) return res.json({ path: '', parent: null, folders: [{ name: 'C:\\', path: 'C:\\' }] })
  if (req.query.path === 'C:\\') return res.json({ path: 'C:\\', parent: '', folders: [{ name: 'Google Drive', path: selectedFolder }] })
  assert.equal(req.query.path, selectedFolder)
  res.json({ path: selectedFolder, parent: 'C:\\', folders: [] })
})
app.post('/api/backups', (_req, res) => { copiesCreated++; res.json({ ok: true, status: { exportConfigured: true } }) })
app.use(express.static(path.resolve('dist')))
app.get('*', (_req, res) => res.sendFile(path.resolve('dist/index.html')))
const server = app.listen(0, '127.0.0.1')
await new Promise(resolve => server.once('listening', resolve))
const base = `http://127.0.0.1:${server.address().port}`
fs.mkdirSync('test-results', { recursive: true })
let browser, page
try {
  browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
  console.log('Navegador de prueba iniciado.')
  const document = await browser.newPage()
  await document.setContent('<h1>Orden ficticia para comprobar controles de impresión</h1>')
  pdf = Buffer.from(await document.pdf())
  await document.close()
  page = await browser.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('dialog', dialog => dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss())
  await page.setViewport({ width: 1600, height: 900 })
  await page.evaluateOnNewDocument(user => localStorage.setItem('service_session_v1', JSON.stringify({ token: 'test.eyJleHAiOjQwMDAwMDAwMDB9.test', user })), user)
  const click = async (text, root = 'body') => {
    await page.waitForFunction((text, root) => [...document.querySelectorAll(`${root} button`)].some(node => node.textContent.trim() === text && !node.disabled && node.getClientRects().length), {}, text, root)
    const button = await page.evaluateHandle((text, root) => [...document.querySelectorAll(`${root} button`)].find(node => node.textContent.trim() === text && !node.disabled && node.getClientRects().length), text, root)
    await button.asElement().click(); await button.dispose()
  }
  await page.goto(base + '/taller', { waitUntil: 'networkidle0' })
  assert.equal(await page.$$eval('.ws-row-technician', nodes => nodes.length), 0)
  await page.click('#queue-available')
  assert.equal(await page.$$eval('.ws-row-technician', nodes => nodes.length), 0)
  await page.click('#queue-working')
  assert.equal(await page.$eval('.ws-row-technician', node => node.textContent), 'Técnico: Miguel')
  console.log('Cola verificada.')
  await page.goto(base + '/ordenes/assigned', { waitUntil: 'networkidle0' })
  await click('Acciones')
  assert.equal(await page.$eval('[role=menu]', node => node.textContent.includes('Editar presupuesto')), false)
  await click('Reasignar técnico', '[role=menu]')
  assert.ok(await page.$eval('[role=dialog]', node => node.textContent.includes('Reasignar técnico')))
  assert.equal(await page.$eval('[role=dialog] select', node => node.value), technician.id)
  await click('Cancelar', '[role=dialog]')
  console.log('Reasignación verificada.')
  for (const includeLabel of [false, true]) {
    await click('Acciones'); await click('Imprimir orden', '[role=menu]')
    await page.waitForSelector('.sc-pdf-pages[aria-busy=false] canvas')
    const checkbox = '.sc-print-controls input[type=checkbox]'
    assert.equal(await page.$eval(checkbox, node => node.checked), true)
    assert.equal(await page.$eval('.sc-print-controls select', node => node.options[0].text), 'Impresora por defecto')
    if (includeLabel) await page.screenshot({ path: 'test-results/print-label-checkbox.png' })
    if (!includeLabel) await page.click(checkbox)
    await click('Imprimir', '.sc-print-actions')
    await page.waitForSelector('[role=dialog]', { hidden: true })
    assert.deepEqual(jobs.at(-1), { id: assigned.id, printer: null, copies: 2, includeLabel })
  }
  console.log('Impresión con y sin etiqueta verificada.')
  Object.assign(assigned, { status: 'presupuesto', notified: true, confirmed: true })
  await page.reload({ waitUntil: 'networkidle0' })
  await click('Acciones'); await click('Devolver al taller', '[role=menu]')
  assert.ok(await page.$eval('[role=dialog]', node => node.textContent.includes('mismo técnico')))
  assert.ok(await page.$eval('[role=dialog]', node => node.textContent.includes('nuevo aviso y aprobación')))
  await click('Confirmar', '[role=dialog]')
  await page.waitForSelector('[role=dialog]', { hidden: true })
  assert.equal(assigned.status, 'en_revision')
  assert.equal(assigned.assignedTo, technician.id)
  assert.equal(assigned.price, 45000)
  assert.equal(assigned.confirmed, false)
  await page.goto(base + '/ordenes/available', { waitUntil: 'networkidle0' })
  await click('Acciones'); await click('Asignar técnico', '[role=menu]'); await click('Cancelar', '[role=dialog]')
  await page.goto(base + '/recepcion', { waitUntil: 'networkidle0' })
  await click('Imprimir plantilla')
  await page.waitForSelector('.sc-pdf-pages[aria-busy=false] canvas')
  assert.equal(await page.$$eval('.sc-print-controls input[type=checkbox]', nodes => nodes.length), 0)
  await click('Imprimir', '.sc-print-actions')
  await page.waitForSelector('[role=dialog]', { hidden: true })
  assert.equal(jobs.at(-1).includeLabel, false)
  await page.goto(base + '/configuracion?tab=backups', { waitUntil: 'networkidle0' })
  await click('Elegir carpeta')
  await click('C:\\', '[role=dialog]')
  await click('Google Drive', '[role=dialog]')
  await click('Usar esta carpeta', '[role=dialog]')
  assert.equal(await page.$eval('input[placeholder="Elegí una carpeta"]', node => node.value), selectedFolder)
  const saved = page.waitForResponse(response => response.url().endsWith('/api/backups/destination') && response.request().method() === 'PUT')
  await click('Guardar carpeta'); await saved
  await click('Crear copia ahora')
  assert.equal(copiesCreated, 1)
  for (const width of [1600, 390]) {
    await page.setViewport({ width, height: 900 })
    if (width < 1366) await page.waitForFunction(() => document.querySelector('.sc-sidebar').getBoundingClientRect().right <= 1)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2), false)
    await page.screenshot({ path: `test-results/backup-settings-${width}.png` })
  }
  await click('Elegir carpeta')
  await page.waitForFunction(() => !document.querySelector('[role=dialog] [role=status]'))
  await page.screenshot({ path: 'test-results/backup-folder-picker-390.png' })
  await click('Cancelar', '[role=dialog]')
  assert.deepEqual(errors, [])
  console.log('Menú, cola, impresión con/sin etiqueta, plantilla y selector de carpeta verificados sin impresiones ni datos reales.')
} catch (error) {
  await page?.screenshot({ path: 'test-results/order-options-failure.png' }).catch(() => {})
  throw error
} finally {
  if (browser) await browser.close()
  await new Promise(resolve => server.close(resolve))
}
