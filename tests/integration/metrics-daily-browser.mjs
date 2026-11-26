import assert from 'node:assert/strict'
import fs from 'node:fs'
import puppeteer from '../../server/node_modules/puppeteer/lib/puppeteer/puppeteer.js'
const base = process.env.VERIFY_URL || 'http://127.0.0.1:8182'
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1):818[123]$/)
assert.equal((await fetch(base + '/api/health').then(r => r.json())).verification, 'service-center-isolated-tests')
const admin = (await fetch(base + '/api/auth/profiles').then(r => r.json())).profiles.find(p => p.role === 'admin')
const session = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profileId: admin.id, password: 'Browser-updated-2026' }) }).then(r => r.json())
assert.ok(session.token)
async function api(route, method = 'GET', body, token = session.token) {
  const response = await fetch(base + '/api' + route, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  const value = await response.json(); assert.equal(response.status, 200, JSON.stringify(value)); return value
}
const password = 'Metrics-daily-2026', suffix = String(Date.now()), profiles = [], orders = []
let browser, customer
try {
  const counter = await api('/users', 'POST', { name: 'Recepción diaria ' + suffix, role: 'recepcion', password }); profiles.push(counter.id)
  const tech = await api('/users', 'POST', { name: 'Técnico diario ' + suffix, role: 'tecnico', password }); profiles.push(tech.id)
  const counterSession = await api('/auth/login', 'POST', { profileId: counter.id, password })
  const techSession = await api('/auth/login', 'POST', { profileId: tech.id, password })
  customer = await api('/customers', 'POST', { fullName: 'Cliente métricas ' + suffix, dni: suffix.slice(-8), phone: '1100000066', address: 'Pruebas' })
  const before = await api('/metrics')
  const { order } = await api('/orders', 'POST', { customerId: customer.id, deviceType: 'Celular', brand: 'Samsung', model: 'A15', diagnosisType: 'visible', fix: 'Flasheo', price: 1000, issue: 'Prueba diaria', noPin: true, conditions: 'Apagado', accessories: 'Sin accesorios' }); orders.push(order.id)
  const old = await api('/orders', 'POST', { customerId: customer.id, isLegacy: true, deviceType: 'Celular', brand: 'Samsung', model: 'A10', price: 0 }); orders.push(old.order.id)
  await api(`/orders/${order.id}/status`, 'POST', { status: 'en_reparacion', assignedTo: tech.id }, techSession.token)
  await api(`/orders/${order.id}/status`, 'POST', { status: 'terminado' }, techSession.token)
  await api(`/orders/${order.id}/notified`, 'POST', { notified: true }, counterSession.token)
  await api(`/orders/${order.id}/status`, 'POST', { status: 'entregado', pickup: { pickupBy: 'client' } }, counterSession.token)
  const metrics = await api('/metrics', 'GET', null, counterSession.token)
  assert.equal(metrics.devicesByPeriod.days.at(-1).count, before.devicesByPeriod.days.at(-1).count + 1)
  assert.equal(metrics.avgRepairHoursByTech.find(row => row.technicianId === tech.id).count, 1)
  browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
  const page = await browser.newPage(), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.evaluateOnNewDocument(value => localStorage.setItem('service_session_v1', JSON.stringify(value)), counterSession)
  await page.setViewport({ width: 1366, height: 900 })
  await page.goto(base + '/metricas', { waitUntil: 'domcontentloaded' }); await page.waitForSelector('.sc-metrics')
  const selector = '[aria-label="Período de equipos recibidos"]'
  assert.equal(await page.$eval(selector, node => node.value), 'day')
  const checkBars = async items => {
    await page.waitForFunction((selector, count) => document.querySelector(selector)?.closest('.sc-metric-panel').querySelectorAll('.sc-metric-bars li').length === count, {}, selector, items.length)
    assert.deepEqual(await page.$eval(selector, node => [...node.closest('.sc-metric-panel').querySelectorAll('.sc-metric-bars li')].map(li => li.title)), items.map(item => `${item.label} · ${item.count}`))
  }
  await checkBars(metrics.devicesByPeriod.days)
  assert.ok(await page.$eval('.sc-metric-tech', node => node.textContent.includes('horas') && !node.textContent.includes('días')))
  await page.select(selector, 'week'); await checkBars(metrics.devicesByPeriod.weeks)
  await page.select(selector, 'month'); await checkBars(metrics.devicesByPeriod.months)
  await page.setViewport({ width: 390, height: 844 }); await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.sc-metrics'); assert.equal(await page.$eval(selector, node => node.value), 'day')
  await checkBars(metrics.devicesByPeriod.days)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2), false)
  fs.mkdirSync('test-results/integracion-ui', { recursive: true })
  await page.screenshot({ path: 'test-results/integracion-ui/metrics-daily-mobile.png', fullPage: true })
  assert.deepEqual(errors, [])
  console.log('✓ Métricas: día inicial, siete fechas, exclusión de equipos anteriores, semana/mes y promedio en horas; recepción en escritorio y móvil.')
} finally {
  await browser?.close()
  for (const id of orders) await api(`/orders/${id}`, 'DELETE')
  if (customer) await api(`/customers/${customer.id}`, 'DELETE')
  for (const id of profiles) await api(`/users/${id}/toggle`, 'POST')
}
