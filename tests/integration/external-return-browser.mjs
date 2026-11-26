import assert from 'node:assert/strict'
import fs from 'node:fs'
import puppeteer from '../../server/node_modules/puppeteer/lib/puppeteer/puppeteer.js'

const base = process.env.VERIFY_URL || 'http://127.0.0.1:8182'
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1):818[123]$/)
assert.equal((await fetch(`${base}/api/health`).then(r => r.json())).verification, 'service-center-isolated-tests')
const admin = (await fetch(`${base}/api/auth/profiles`).then(r => r.json())).profiles.find(user => user.role === 'admin')
const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profileId: admin.id, password: process.env.VERIFY_ADMIN_PASSWORD || 'Browser-updated-2026' }) }).then(r => r.json())
assert.ok(login.token)
async function api(route, method = 'GET', body, token = login.token, expected = 200) {
  const response = await fetch(`${base}/api${route}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  const result = await response.json()
  assert.equal(response.status, expected, `${route}: ${JSON.stringify(result)}`)
  return result
}
const password = 'External-return-2026', suffix = Date.now().toString()
const orders = [], profiles = []
const originalExternals = (await api('/bootstrap')).catalog.externalTechnicians || []
let browser, page, customer
fs.mkdirSync('test-results/integracion-ui', { recursive: true })
try {
  const counter = await api('/users', 'POST', { name: `Recepción regreso ${suffix}`, role: 'recepcion', password }); profiles.push(counter)
  const tech = await api('/users', 'POST', { name: `Técnico regreso ${suffix}`, role: 'tecnico', password }); profiles.push(tech)
  const counterSession = await api('/auth/login', 'POST', { profileId: counter.id, password })
  const techSession = await api('/auth/login', 'POST', { profileId: tech.id, password })
  assert.ok(counterSession.token && techSession.token)
  await api('/catalog/lists', 'PUT', { externalTechnicians: ['Laboratorio Norte', 'Laboratorio Sur'] })
  customer = await api('/customers', 'POST', { fullName: `Cliente regreso ${suffix}`, dni: suffix.slice(-8), phone: '1100000040', address: 'Pruebas 123' })
  const createOrder = async (index, fields = {}) => {
    const { order } = await api('/orders', 'POST', { customerId: customer.id, deviceType: 'Celular', brand: 'Samsung', model: `Regreso ${index} ${suffix}`, diagnosisType: 'revision', issue: 'Revisar equipo', conditions: 'Sin observaciones', accessories: 'Sin accesorios', noPin: true, ...fields })
    orders.push(order)
    return order
  }
  for (let i = 0; i < 6; i++) {
    const order = await createOrder(i, [0, 2].includes(i) ? { diagnosisType: 'visible', fix: 'Flasheo', price: 40000 } : {})
    await api(`/orders/${order.id}/status`, 'POST', { status: 'en_tercero', externalTech: 'Laboratorio Norte' }, counterSession.token)
    if (i === 4) assert.equal((await api(`/orders/${order.id}/status`, 'POST', { status: 'recibido' }, counterSession.token)).order.status, 'devuelto_externo')
  }
  const incomeBefore = (await api('/metrics', 'GET', null, counterSession.token)).income
  browser = await puppeteer.launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
  page = await browser.newPage()
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.evaluateOnNewDocument(session => {
    if (!localStorage.getItem('service_session_v1')) localStorage.setItem('service_session_v1', JSON.stringify(session))
    const NativeEventSource = window.EventSource
    window.testStreams = []
    window.EventSource = class extends NativeEventSource {
      constructor(...args) { super(...args); window.testStreams.push(this) }
    }
  }, counterSession)
  await page.setViewport({ width: 1366, height: 900 })
  const click = async (label, root = 'body') => {
    await page.waitForFunction((label, root) => [...document.querySelectorAll(`${root} button`)].some(node => node.getClientRects().length && !node.disabled && node.textContent.trim() === label), {}, label, root)
    const button = await page.evaluateHandle((label, root) => [...document.querySelectorAll(`${root} button`)].findLast(node => node.getClientRects().length && !node.disabled && node.textContent.trim() === label), label, root)
    await button.asElement().focus(); await page.keyboard.press('Enter'); await button.dispose()
  }
  const fill = async (selector, value) => { await page.$eval(selector, node => { node.focus(); node.select() }); await page.keyboard.type(String(value)) }
  const show = async (order, queue = 'externos') => {
    await page.waitForSelector(`#queue-${queue}`); await page.click(`#queue-${queue}`)
    await page.waitForSelector(`[data-order-id="${order.id}"]`); await page.click(`[data-order-id="${order.id}"]`)
    await page.waitForFunction(model => document.querySelector('.ws-sheet h2')?.textContent.includes(model), {}, order.model)
  }
  const submit = async (label, route) => {
    const saved = page.waitForResponse(response => new URL(response.url()).pathname === `/api${route}` && ['POST', 'PUT'].includes(response.request().method()))
    await click(label, '[role=dialog]')
    const response = await saved
    const result = await response.json()
    assert.equal(response.status(), 200, JSON.stringify(result))
    await page.waitForSelector('[role=dialog]', { hidden: true })
    return result.order
  }
  const beginReturn = async (order, footer = 'Registrar regreso') => {
    await show(order); await click(footer, '.ws-footer')
    if (footer === 'Registrar regreso') {
      assert.equal(await page.$('[name=external-result]'), null)
      const arrived = await submit('Confirmar', `/orders/${order.id}/external-return`)
      assert.equal(arrived.status, 'devuelto_externo'); assert.ok(arrived.externalReturnAt)
      assert.equal(arrived.deliveredAt, null)
      await show(order)
      await click('Elegir siguiente paso', '.ws-footer')
    }
    await page.waitForSelector('[role=dialog] select')
    assert.equal(await page.$('[name=external-result]'), null)
    assert.equal(await page.$eval('[role=dialog] button.primary', node => node.disabled), true)
  }
  const chooseResult = async repaired => {
    await page.select('[role=dialog] select', 'pickup')
    const radios = await page.$$('[role=dialog] input[name=external-result]')
    await radios[repaired ? 0 : 1].click()
  }
  const returnOrder = order => submit('Guardar siguiente paso', `/orders/${order.id}/external-return`)
  const approve = async (order, destination) => {
    await show(order, 'avisar'); await click('Avisar al cliente', '.ws-footer')
    await submit('Registrar aviso', `/orders/${order.id}/notified`)
    await show(order, 'respuesta'); await click('Registrar respuesta', '.ws-footer')
    assert.equal(await page.$eval('[role=dialog] select', node => node.value), destination)
    return submit('Guardar respuesta', `/orders/${order.id}/confirm`)
  }

  await page.goto(`${base}/recepcion`, { waitUntil: 'domcontentloaded' })
  await beginReturn(orders[0])
  await chooseResult(true)
  await page.setViewport({ width: 390, height: 844 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2), false)
  assert.ok(await page.$$eval('[name=external-result]', nodes => nodes.every(node => node.getBoundingClientRect().width <= 20 && node.getBoundingClientRect().height <= 20)))
  await page.screenshot({ path: 'test-results/integracion-ui/external-return-reception.png', fullPage: true })
  const ready = await returnOrder(orders[0])
  assert.equal(ready.status, 'terminado'); assert.equal(ready.price, 40000); assert.equal(ready.fix, 'Flasheo')
  assert.equal(ready.notified, false); assert.equal(ready.repairedBy, null); assert.equal(ready.deliveredAt, null)
  await page.setViewport({ width: 1366, height: 900 })

  await beginReturn(orders[1])
  await page.select('[role=dialog] select', 'budget')
  assert.equal(await page.$$eval('[role=dialog] select', nodes => nodes[1].value), 'externo')
  await page.click('[role=dialog] [aria-label="Elegir otro arreglo"]')
  await page.waitForSelector('input[placeholder="Buscar arreglo..."]')
  await page.type('[role=dialog] textarea', `Reparación externa especial ${suffix}`)
  await click('Agregar', '[role=dialog]')
  await page.waitForFunction(() => document.querySelectorAll('[role=dialog]').length === 1)
  await fill('[role=dialog] input[inputmode=decimal]', '65000')
  const quote = await returnOrder(orders[1])
  assert.equal(quote.status, 'presupuesto'); assert.equal(quote.price, 65000)
  assert.equal(quote.fix, `Reparación Externa Especial ${suffix}`); assert.equal(quote.budgetDestination, 'externo')
  assert.equal(quote.notified, false); assert.equal(quote.confirmed, false); assert.equal(quote.assignedTo, null)
  const approved = await approve(orders[1], 'externo')
  assert.equal(approved.status, 'presupuesto'); assert.equal(approved.confirmed, true); assert.equal(approved.assignedTo, null)
  await show(orders[1]); await page.waitForFunction(() => document.querySelector('.ws-footer')?.textContent.includes('Enviar a externo'))
  assert.ok(!(await api('/bootstrap', 'GET', null, techSession.token)).orders.some(order => order.id === orders[1].id))
  const context = await browser.createBrowserContext(), workshop = await context.newPage()
  workshop.on('pageerror', error => errors.push(error.message))
  await workshop.evaluateOnNewDocument(session => localStorage.setItem('service_session_v1', JSON.stringify(session)), techSession)
  await workshop.goto(`${base}/taller`, { waitUntil: 'domcontentloaded' }); await workshop.waitForSelector('#queue-available'); await workshop.click('#queue-available')
  assert.equal(await workshop.$(`[data-order-id="${orders[1].id}"]`), null)
  const pendingSend = page.waitForResponse(response => new URL(response.url()).pathname === `/api/orders/${orders[1].id}/status` && response.request().method() === 'POST')
  await click('Enviar a externo', '.ws-footer')
  const pendingDispatch = (await (await pendingSend).json()).order
  assert.equal(pendingDispatch.status, 'en_tercero'); assert.equal(pendingDispatch.externalTech, ''); assert.equal(pendingDispatch.externalSentAt, null)
  await show(pendingDispatch); await click('Asignar técnico externo', '.ws-footer')
  await page.select('[role=dialog] select', 'Laboratorio Sur')
  const resent = await submit('Confirmar envío', `/orders/${orders[1].id}/status`)
  assert.equal(resent.status, 'en_tercero'); assert.equal(resent.externalTech, 'Laboratorio Sur')

  await beginReturn(orders[2]); await chooseResult(true)
  await fill('[role=dialog] input[inputmode=decimal]', '79000')
  const changed = await returnOrder(orders[2])
  assert.equal(changed.status, 'presupuesto'); assert.equal(changed.price, 79000); assert.equal(changed.budgetDestination, 'retiro')
  assert.equal(changed.notified, false); assert.equal(changed.confirmed, false)
  const approvedReady = await approve(orders[2], 'retiro')
  assert.equal(approvedReady.status, 'terminado'); assert.equal(approvedReady.notified, false); assert.equal(approvedReady.confirmed, true)
  await show(orders[2], 'avisar'); await click('Avisar al cliente', '.ws-footer')
  await submit('Registrar aviso', `/orders/${orders[2].id}/notified`)
  await show(orders[2], 'retiros'); await click('Acciones'); await click('Reabrir presupuesto', '[role=menu]')
  await page.waitForSelector('[role=dialog] input[inputmode=decimal]')
  assert.equal(await page.$eval('[role=dialog] input[inputmode=decimal]', node => node.value), '79.000')
  assert.ok(await page.$eval('[role=dialog]', node => node.textContent.includes('Después de aprobar')))
  await page.select('[role=dialog] select', 'externo')
  const reopened = await submit('Guardar presupuesto', `/orders/${orders[2].id}`)
  assert.equal(reopened.status, 'presupuesto'); assert.equal(reopened.budgetDestination, 'externo')
  assert.equal(reopened.confirmed, false); assert.equal(reopened.confirmedAt, null)
  assert.equal(reopened.notified, false); assert.equal(reopened.notifiedAt, null)

  await beginReturn(orders[3]); await page.select('[role=dialog] select', 'workshop')
  const internal = await returnOrder(orders[3])
  assert.equal(internal.status, 'recibido'); assert.equal(internal.assignedTo, null); assert.equal(internal.acceptedAt, null)
  await workshop.waitForSelector(`[data-order-id="${orders[3].id}"]`)
  await beginReturn(orders[4], 'Elegir siguiente paso')
  await page.select('[role=dialog] select', 'workshop')
  await click('Cerrar', '[role=dialog]')
  const pending = (await api(`/orders/${orders[4].id}`)).order
  assert.equal(pending.status, 'devuelto_externo'); assert.equal(pending.assignedTo, null)
  await page.waitForFunction(() => document.querySelector('.ws-footer')?.textContent.includes('Elegir siguiente paso'))
  await api(`/orders/${orders[4].id}`, 'PUT', { fix: 'Batería' }, counterSession.token)
  await show(orders[4])
  await page.waitForFunction(() => document.querySelector('.ws-work')?.textContent.includes('Batería'))
  await click('Elegir siguiente paso', '.ws-footer')
  assert.equal(await page.$eval('[role=dialog] select', node => node.value), '', 'Una versión distinta descarta el borrador anterior.')
  await page.select('[role=dialog] select', 'external')
  assert.equal(await page.$('[name=external-result]'), null)
  assert.equal(await page.$('[role=dialog] input[inputmode=decimal]'), null)
  const another = await returnOrder(orders[4])
  assert.equal(another.status, 'en_tercero'); assert.equal(another.externalTech, ''); assert.equal(another.price, 0)
  assert.equal(another.externalReturnAt, pending.externalReturnAt); assert.equal(another.externalSentAt, null)
  await beginReturn(orders[5]); await chooseResult(false)
  await fill('[role=dialog] input[inputmode=decimal]', '0')
  const rejected = await returnOrder(orders[5])
  assert.equal(rejected.status, 'presupuesto_rechazado'); assert.equal(rejected.rejectedCharge, 0); assert.equal(rejected.deliveredAt, null)
  assert.deepEqual((await api('/metrics', 'GET', null, counterSession.token)).income, incomeBefore)
  await api(`/orders/${orders[4].id}/external-return`, 'POST', { repaired: true }, techSession.token, 403)

  await page.waitForSelector('nav a[href="/metricas"]'); await page.click('nav a[href="/metricas"]')
  await page.waitForSelector('.sc-metrics')
  const metrics = await api('/metrics', 'GET', null, counterSession.token)
  assert.deepEqual(metrics, await api('/metrics'))
  for (const heading of ['Ingresos por entregas', 'Entregas de los últimos 7 días', 'Equipos recibidos', 'Marcas más reparadas', 'Modelos más reparados', 'Tiempo promedio de reparación']) assert.ok((await page.$eval('.sc-metrics', node => node.textContent)).includes(heading))
  const formattedIncome = values => Object.values(values).map(value => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 2 }).format(value).replace(/\s/g, ''))
  const waitIncome = values => page.waitForFunction(expected => JSON.stringify([...document.querySelectorAll('.sc-metric-income > div > dd:first-of-type')].map(node => node.textContent.replace(/\s/g, ''))) === JSON.stringify(expected), {}, formattedIncome(values))
  await waitIncome(metrics.income)
  await page.waitForFunction(() => window.testStreams.at(-1)?.readyState === EventSource.OPEN)
  const incomeOrder = await createOrder('ingreso', { diagnosisType: 'visible', fix: 'Flasheo', price: 12345, isSimpleService: true })
  await api(`/orders/${incomeOrder.id}/status`, 'POST', { status: 'terminado' })
  await api(`/orders/${incomeOrder.id}/notified`, 'POST', { notified: true }, counterSession.token)
  await api(`/orders/${incomeOrder.id}/status`, 'POST', { status: 'entregado', pickup: { pickupBy: 'client' } }, counterSession.token)
  const increased = (await api('/metrics', 'GET', null, counterSession.token)).income
  for (const period of ['today', 'week', 'month']) assert.equal(increased[period], metrics.income[period] + 12345)
  await waitIncome(increased)
  await api(`/orders/${incomeOrder.id}`, 'DELETE')
  orders.splice(orders.findIndex(order => order.id === incomeOrder.id), 1)
  await waitIncome(metrics.income)
  await api('/metrics', 'GET', null, techSession.token, 403)
  await workshop.goto(`${base}/metricas`, { waitUntil: 'domcontentloaded' }); await workshop.waitForSelector('#queue-available')
  assert.equal(await workshop.$('nav a[href="/metricas"]'), null); assert.equal(await workshop.$('.sc-metrics'), null)

  await page.click('[aria-label="Cambiar de perfil"]')
  await page.waitForFunction(name => [...document.querySelectorAll('[role=menuitem] strong')].some(node => node.textContent === name), {}, tech.user.name)
  await page.evaluate(name => [...document.querySelectorAll('[role=menuitem]')].find(node => node.querySelector('strong')?.textContent === name).click(), tech.user.name)
  await page.waitForSelector('[role=dialog] input[type=password]'); await page.type('[role=dialog] input[type=password]', password)
  await click('Cambiar', '[role=dialog]'); await page.waitForSelector('#queue-available')
  assert.equal(await page.$('.sc-metrics'), null); assert.equal(await page.$('nav a[href="/metricas"]'), null)
  assert.deepEqual(errors, [])
  console.log('✓ Regreso guiado: reparado, nuevo presupuesto externo, aprobación y reenvío explícito, importe actualizado, reapertura, taller, pendiente y retiro cero. Métricas de recepción, SSE y restricciones del técnico verificadas.')
} catch (error) {
  await page?.screenshot({ path: 'test-results/integracion-ui/external-return-failure.png', fullPage: true }).catch(() => {})
  throw error
} finally {
  await browser?.close()
  for (const order of orders) await api(`/orders/${order.id}`, 'DELETE')
  if (customer) await api(`/customers/${customer.id}`, 'DELETE')
  for (const profile of profiles) await api(`/users/${profile.id}/toggle`, 'POST')
  await api('/catalog/lists', 'PUT', { externalTechnicians: originalExternals })
}
