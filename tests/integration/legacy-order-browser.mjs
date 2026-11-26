import assert from 'node:assert/strict'
import fs from 'node:fs'
import puppeteer from '../../server/node_modules/puppeteer/lib/puppeteer/puppeteer.js'

const base = process.env.VERIFY_URL || 'http://127.0.0.1:8181', ui = process.env.UI_URL || base
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1):818[123]$/)
assert.match(ui, /^http:\/\/(localhost|127\.0\.0\.1):(818[123]|517[67])$/)
for (const url of new Set([base, ui])) assert.equal((await fetch(`${url}/api/health`).then(r => r.json())).verification, 'service-center-isolated-tests')
const admin = (await fetch(`${base}/api/auth/profiles`).then(r => r.json())).profiles.find(profile => profile.role === 'admin')
const session = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profileId: admin.id, password: 'Browser-updated-2026' }) }).then(r => r.json())
assert.ok(session.token)
async function api(route, method = 'GET', body) {
  const response = await fetch(`${base}/api${route}`, { method, headers: { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  const result = await response.json(); assert.ok(response.ok, `${route}: ${JSON.stringify(result)}`); return result
}
const browser = await puppeteer.launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage()
page.setDefaultTimeout(20000)
const errors = [], submissions = [], edits = [], prints = []
let order, customerId, releaseSave, markSaveSent
let phase = 'opening form'
page.on('pageerror', error => errors.push(error.message))
page.on('dialog', dialog => dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss())
const saveGate = new Promise(resolve => { releaseSave = resolve })
const saveSent = new Promise(resolve => { markSaveSent = resolve })
await page.setRequestInterception(true)
page.on('request', async request => {
  if (request.method() === 'POST' && /\/api\/orders$/.test(request.url())) { submissions.push(JSON.parse(request.postData())); markSaveSent(); await saveGate }
  if (request.method() === 'PUT' && /\/api\/orders\//.test(request.url())) edits.push(JSON.parse(request.postData()))
  if (request.method() === 'POST' && /\/print(-label)?$/.test(request.url())) {
    prints.push(request.url()); return request.respond({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
  }
  if (!request.isInterceptResolutionHandled()) await request.continue().catch(() => {})
})
page.on('response', async response => {
  if (response.request().method() === 'POST' && /\/api\/customers$/.test(response.url()) && response.ok()) customerId = (await response.json()).id
})
async function click(text, root = 'body') {
  await page.waitForFunction((text, root) => [...document.querySelectorAll(`${root} button`)].some(button => button.textContent.trim() === text && !button.disabled && button.getClientRects().length), {}, text, root)
  const button = await page.evaluateHandle((text, root) => [...document.querySelectorAll(`${root} button`)].find(button => button.textContent.trim() === text && !button.disabled && button.getClientRects().length), text, root)
  await button.asElement().focus(); await page.keyboard.press('Enter'); await button.dispose()
}
async function fill(selector, value) {
  await page.focus(selector); await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control'); await page.keyboard.press('Backspace'); if (value) await page.type(selector, value)
}
async function switchMode(text) {
  await page.$eval('button[aria-label="Más opciones del formulario"]', async button => {
    button.scrollIntoView({ block: 'center' })
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    button.focus({ preventScroll: true })
  })
  await page.keyboard.press('Enter')
  await click(text, '[role=menu]')
}
try {
  await page.evaluateOnNewDocument(session => localStorage.setItem('service_session_v1', JSON.stringify(session)), session)
  await page.setViewport({ width: 1366, height: 900 })
  await page.goto(`${ui}/recepcion`)
  await click('Nueva orden')
  await page.waitForSelector('.sc-intake-form')
  const toolbar = await page.evaluate(() => {
    const search = [...document.querySelectorAll('.sc-intake-form button')].find(button => button.textContent.trim() === 'Buscar cliente').getBoundingClientRect()
    const more = document.querySelector('button[aria-label="Más opciones del formulario"]')
    return { search: search.left, more: more.getBoundingClientRect().left, type: more.type, text: more.textContent.trim() }
  })
  assert.ok(toolbar.search < toolbar.more)
  assert.equal(toolbar.type, 'button'); assert.equal(toolbar.text, '')
  await page.click('button[aria-label="Más opciones del formulario"]')
  await page.waitForSelector('[role=menu]')
  await page.keyboard.press('Escape')
  await page.waitForSelector('[role=menu]', { hidden: true })
  assert.ok(await page.$('.sc-intake-form'), 'Escape cierra solo el menú')
  assert.equal(await page.$eval('button[aria-label="Más opciones del formulario"]', button => button === document.activeElement), true)
  assert.equal(await page.$('[data-notification=error]'), null, 'Abrir el menú no envía el formulario')

  phase = 'switching modes'
  const name = `Anterior navegador ${Date.now()}`
  await fill('input[placeholder="Nombre completo *"]', name)
  await fill('input[placeholder="Teléfono"]', '1100000999')
  await page.click('button[title=Otro]')
  await fill('input[placeholder="Describí el tipo de dispositivo..."]', 'Equipo antiguo')
  await fill('input[placeholder="Marca (o Sin marca)"]', 'Marca anterior')
  await fill('input[placeholder="Modelo o identificación del equipo"]', 'Modelo anterior')
  await fill('input[placeholder="Costo del arreglo"]', '345')
  await fill('input[placeholder="0"]', '70')
  await page.evaluate(() => {
    for (const text of ['Servicio simple', 'Enviar a técnico externo']) [...document.querySelectorAll('.sc-intake-form label')].find(label => label.textContent.trim() === text).querySelector('input').click()
  })
  await click('Revisión', '.sc-intake-form')
  await switchMode('Cargar equipo anterior')
  phase = 'validating balance and draft'
  await page.waitForFunction(() => document.querySelector('[role=dialog] h2')?.textContent === 'Cargar equipo anterior')
  assert.equal(await page.$eval('input[placeholder="Saldo pendiente"]', input => input.value), '345')
  assert.equal(await page.$eval('input[placeholder="DNI"]', input => input.required), false)
  assert.equal(await page.$eval('input[placeholder="Domicilio"]', input => input.required), false)
  await switchMode('Volver a orden nueva')
  assert.equal(await page.$('input[placeholder="Costo del arreglo"]'), null, 'Se conserva Revisión al alternar')
  await click('Reparación', '.sc-intake-form')
  assert.equal(await page.$eval('input[placeholder="Costo del arreglo"]', input => input.value), '345')
  assert.equal(await page.$eval('input[placeholder="0"]', input => input.value), '70')
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.sc-intake-form label')].find(label => label.textContent.trim() === 'Servicio simple').querySelector('input').checked), true)
  await click('Revisión', '.sc-intake-form')
  await switchMode('Cargar equipo anterior')
  await fill('input[placeholder="Saldo pendiente"]', '')
  await click('Guardar', '.sc-intake-form')
  await page.waitForFunction(() => document.querySelector('[data-notification=error]')?.textContent.includes('saldo pendiente'))
  assert.equal(submissions.length, 0)
  await fill('input[placeholder="Saldo pendiente"]', '0')
  await page.$eval('.sc-intake-form input[type=date]', input => { const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, '2025-01-02'); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })) })
  await fill('input[placeholder="Número de orden anterior"]', 'Papel 009')
  await click('Cancelar', '.sc-intake-form')
  await click('Nueva orden')
  assert.equal(await page.$eval('[role=dialog] h2', heading => heading.textContent), 'Cargar equipo anterior')
  assert.equal(await page.$eval('input[placeholder="Nombre completo *"]', input => input.value), name)
  assert.equal(await page.$eval('input[placeholder="Número de orden anterior"]', input => input.value), 'Papel 009')
  for (const theme of ['light', 'dark']) for (const width of [1366, 390]) {
    await page.setViewport({ width, height: 900 })
    await page.evaluate(dark => document.documentElement.classList.toggle('dark', dark), theme === 'dark')
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('[role=dialog]')].every(dialog => { const rect = dialog.getBoundingClientRect(); return rect.left >= 0 && rect.right <= innerWidth + 1 && dialog.scrollWidth <= dialog.clientWidth + 1 })), `${width} ${theme}: formulario sin desbordes`)
    fs.mkdirSync('test-results/integracion-ui', { recursive: true })
    if (width === 390) await page.screenshot({ path: `test-results/integracion-ui/anterior-${theme}-390.png` })
  }
  phase = 'saving legacy order'
  const [saved] = await Promise.all([
    page.waitForResponse(response => /\/api\/orders$/.test(response.url()) && response.request().method() === 'POST'),
    (async () => {
      await click('Guardar', '.sc-intake-form')
      await saveSent
      await page.waitForFunction(() => document.querySelector('button[aria-label="Más opciones del formulario"]')?.disabled)
      assert.equal(submissions.length, 1)
      releaseSave()
    })(),
  ])
  const result = await saved.json(); assert.ok(result.order, JSON.stringify(result)); order = result.order
  assert.equal(submissions[0].isLegacy, true)
  assert.equal(submissions[0].price, 0); assert.equal(submissions[0].advance, 0)
  assert.equal(submissions[0].diagnosisType, 'visible'); assert.equal(submissions[0].isSimpleService, false); assert.equal(submissions[0].isExternal, false)
  assert.equal(order.previousReceivedOn, '2025-01-02'); assert.equal(order.previousOrderNumber, 'Papel 009')
  assert.equal(order.price, 0); assert.equal(order.advance, 0); assert.equal(order.isLegacy, true)
  assert.equal(order.accessories, ''); assert.equal(order.conditions, ''); assert.equal(order.fix, ''); assert.equal(order.issue, '')
  await page.waitForSelector('.sc-intake-form', { hidden: true })
  assert.equal(prints.length, 0)

  phase = 'editing without changes'
  await page.goto(`${ui}/ordenes/${order.id}`)
  await click('Acciones'); await click('Editar orden', '[role=menu]')
  await page.waitForSelector('.sc-intake-form')
  assert.equal(await page.$('button[aria-label="Más opciones del formulario"]'), null)
  assert.equal(await page.$eval('input[placeholder="DNI"]', input => input.required), false)
  await click('Guardar cambios', '.sc-intake-form')
  await page.waitForSelector('.sc-intake-form', { hidden: true })
  assert.equal(edits.length, 0, 'Editar sin cambios no envía una actualización')
  await click('Acciones'); await click('Editar orden', '[role=menu]')
  await page.waitForSelector('.sc-intake-form')
  phase = 'editing previous reference'
  await fill('input[placeholder="Número de orden anterior"]', 'Papel corregido')
  const [updated] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'PUT' && response.url().endsWith(`/api/orders/${order.id}`)),
    click('Guardar cambios', '.sc-intake-form'),
  ])
  assert.ok((await updated.json()).order)
  assert.equal(edits.length, 1)
  assert.deepEqual(edits[0], { previousOrderNumber: 'Papel corregido', expected: { previousOrderNumber: 'Papel 009', status: order.status } })
  assert.deepEqual(errors, [])
  console.log('✓ Equipo anterior: menú accesible, Escape, borrador, saldo cero, campos opcionales, payload y edición CAS sin cambios espurios.')
} catch (error) {
  console.error('Legacy browser failure:', { phase, ordersSent: submissions.length, notifications: await page.$$eval('[data-notification]', nodes => nodes.map(node => node.textContent)).catch(() => []) })
  fs.mkdirSync('test-results/integracion-ui', { recursive: true })
  await page.screenshot({ path: 'test-results/integracion-ui/anterior-fallo.png', fullPage: true }).catch(() => {})
  throw error
} finally {
  releaseSave()
  await browser.close()
  if (order) await api(`/orders/${order.id}`, 'DELETE')
  if (customerId) await api(`/customers/${customerId}`, 'DELETE')
}
