import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import bcrypt from '../../server/node_modules/bcryptjs/index.js'
import puppeteer from '../../server/node_modules/puppeteer/lib/puppeteer/puppeteer.js'
import { prisma } from '../../server/db.js'

const base = process.env.VERIFY_URL, ui = process.env.UI_URL || base
assert.match(base || '', /^http:\/\/127\.0\.0\.1:8183$/)
assert.match(ui || '', /^http:\/\/127\.0\.0\.1:5176$/)
assert.match(new URL(process.env.DATABASE_URL).pathname, /^\/service_center_verify_usability$/)
assert.equal((await fetch(base + '/api/health').then(r => r.json())).verification, 'service-center-isolated-tests')
const output = path.resolve('test-results/usability')
fs.mkdirSync(output, { recursive: true })
const admin = (await fetch(base + '/api/auth/profiles').then(r => r.json())).profiles.find(p => p.role === 'admin')
const auth = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profileId: admin.id, password: process.env.INITIAL_ADMIN_PASSWORD }) }).then(r => r.json())
assert.ok(auth.token)
const prefix = 'ux-' + randomUUID()
const customerIds = [prefix + '-a', prefix + '-b'], techId = prefix + '-tech'
const fixture = Array.from({ length: 28 }, (_, i) => ({
  id: prefix + '-' + i, orderNumber: 'OS' + (10001 + i), customerId: customerIds[i % 2],
  brand: 'Motorola', model: i < 2 ? 'Moto G22' : 'Prueba ' + i, deviceType: 'Celular',
  status: i === 0 ? 'presupuesto' : 'en_reparacion', price: i === 0 ? 0 : (i + 1) * 1000,
  diagnosisType: 'visible', fix: 'Módulo', issue: 'Notas de prueba', conditions: 'Sin observaciones',
  accessories: 'Sin accesorios', noPin: true, assignedTo: techId,
  createdAt: new Date(Date.UTC(2026, 10, 1, 12, i)),
}))
let browser
try {
  await prisma.customer.createMany({ data: customerIds.map((id, i) => ({ id, fullName: i ? 'Cliente con un nombre de prueba especialmente largo para verificar el espacio disponible' : 'Ana García', dni: String(39000001 + i), address: 'Calle Prueba 123', phone: '1100000000' })) })
  await prisma.user.create({ data: { id: techId, name: 'Técnico UX', role: 'tecnico', active: true, password: bcrypt.hashSync('Usability-tech-2026', 4) } })
  await prisma.order.createMany({ data: fixture })
  browser = await puppeteer.launch({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH, headless: true, args: ['--no-sandbox'] })
  const page = await browser.newPage(), errors = []
  page.setDefaultTimeout(15000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('dialog', dialog => dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss())
  await page.evaluateOnNewDocument(({ session, origin }) => {
    if (location.origin === origin) localStorage.setItem('service_session_v1', JSON.stringify(session))
  }, { session: auth, origin: new URL(ui).origin })
  const go = async route => { await page.goto(ui + route, { waitUntil: 'domcontentloaded' }); await page.waitForSelector('.sc-sidebar') }
  const click = async (text, root = 'body') => {
    const handle = await page.evaluateHandle((text, root) => [...document.querySelectorAll(root + ' button')].find(node => node.getClientRects().length && !node.disabled && node.textContent.trim() === text), text, root)
    assert.ok(handle.asElement(), 'Botón visible: ' + text)
    await handle.asElement().click(); await handle.dispose()
  }
  const fill = async (selector, value) => {
    await page.click(selector, { clickCount: 3 }); await page.keyboard.press('Backspace'); await page.type(selector, value)
  }
  const visible = selector => page.$eval(selector, node => !!node.getClientRects().length)
  const settle = () => page.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation.playState === 'running' && animation.effect?.getComputedTiming().endTime !== Infinity).map(animation => animation.finished.catch(() => {}))))
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  await go('/ordenes'); await page.waitForSelector('.orders-mobile-row')
  assert.equal(await page.$eval('.sc-sidebar', node => node.inert), true)
  await page.click('[aria-label="Abrir menú"]')
  await page.waitForFunction(() => document.querySelector('.sc-sidebar').contains(document.activeElement))
  for (let i = 0; i < 32; i++) {
    await page.keyboard.press('Tab')
    assert.equal(await page.evaluate(() => document.querySelector('.sc-sidebar').contains(document.activeElement)), true)
  }
  await page.click('[aria-label="Cambiar de perfil"]')
  await page.waitForSelector('[role=menu]')
  await page.$$eval('[role=menu] button', nodes => nodes.find(node => node.textContent.includes('Técnico UX')).click())
  await page.waitForSelector('[role=dialog]')
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab')
    assert.equal(await page.evaluate(() => !!document.activeElement.closest('[role=dialog]')), true)
  }
  await page.keyboard.press('Escape'); await page.waitForSelector('[role=dialog]', { hidden: true })
  assert.equal(await page.$eval('[aria-label="Abrir menú"]', node => node.getAttribute('aria-expanded')), 'true')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.activeElement.getAttribute('aria-label') === 'Abrir menú')
  await page.setViewport({ width: 1600, height: 900, isMobile: true, hasTouch: true })
  await page.waitForFunction(() => !document.querySelector('.sc-sidebar').inert)
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  await page.waitForFunction(() => document.querySelector('.sc-sidebar').inert)
  await settle()
  console.log('✓ Menú cerrado sin foco, ciclo de Tab, diálogo de perfil prioritario y regreso al botón al cerrar.')

  const firstTop = await page.$eval('.orders-mobile-row', node => node.getBoundingClientRect().top)
  assert.ok(firstTop < 400, 'Primera orden antes de400px: ' + firstTop)
  await page.click('.orders-filter-toggle')
  await page.select('[aria-label="Estado de la orden"]', 'presupuesto')
  await page.waitForFunction(() => [...document.querySelectorAll('.orders-mobile-row')].filter(n => n.getClientRects().length).length === 1)
  await page.click('.orders-filter-toggle')
  assert.equal(await page.$eval('.orders-filter-toggle', node => node.textContent.includes('(1)')), true)
  assert.equal(await page.$eval('[aria-label="Estado de la orden"]', node => node.value), 'presupuesto')
  await page.setViewport({ width: 1600, height: 900, isMobile: true, hasTouch: true })
  assert.equal(await visible('[aria-label="Estado de la orden"]'), true)
  assert.equal(await page.$eval('[aria-label="Estado de la orden"]', node => node.value), 'presupuesto')
  await click('Limpiar')
  await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 25)
  const priceResponse = page.waitForResponse(r => r.url().includes('/api/orders?') && r.url().includes('sortKey=price') && r.url().includes('sortDir=asc'))
  await page.focus('th[aria-sort] button')
  await page.evaluate(() => [...document.querySelectorAll('th button')].find(node => node.textContent.trim() === 'Precio').focus())
  await page.keyboard.press('Enter'); await priceResponse
  await page.waitForFunction(() => document.querySelector('tbody tr').textContent.includes('OS10001'))
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'Precio')
  assert.equal(await page.evaluate(() => document.activeElement.closest('th').getAttribute('aria-sort')), 'ascending')
  await click('Siguiente'); await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 3)
  await page.keyboard.press('Tab')
  await page.evaluate(() => [...document.querySelectorAll('th button')].find(node => node.textContent.trim() === 'Precio').focus())
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelector('tbody tr').textContent.includes('OS10028'))
  assert.equal(await page.$eval('[aria-label="Órdenes por página"]', node => node.value), '25')
  console.log('✓ Filtros persistentes al cerrar/redimensionar, ordenamiento por teclado y reinicio de página.')

  for (const [width, height] of [[390, 844], [360, 640], [1600, 900], [1920, 1080]]) {
    await page.setViewport({ width, height, isMobile: width <= 700, hasTouch: width <= 700 })
    // isMobile changes can reload the document; wait for the authenticated list.
    await page.waitForSelector('.orders-mobile-row')
    for (const dark of [false, true]) {
      await page.evaluate(dark => document.documentElement.classList.toggle('dark', dark), dark)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2), false)
      assert.equal(await visible('.orders-mobile-list'), width <= 700)
      assert.equal(await visible('.orders-desktop-only table'), width > 700)
      const unnamed = await page.$$eval('.orders-page select', nodes => nodes.filter(node => node.getClientRects().length && !node.getAttribute('aria-label') && !node.labels?.length).length)
      assert.equal(unnamed, 0)
      await settle(); await page.screenshot({ path: path.join(output, `ordenes-${width}-${dark ? 'oscuro' : 'claro'}.png`) })
    }
  }
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  await go('/taller'); await page.waitForSelector('.ws-queue-row')
  await fill('.ws-search input', 'G22')
  await page.waitForFunction(() => document.querySelectorAll('.ws-queue-row').length === 2)
  const identity = await page.$$eval('.ws-row-identity', nodes => nodes.map(node => node.textContent))
  assert.ok(identity.some(text => text.includes('OS10001') && text.includes('Ana García')))
  assert.ok(identity.some(text => text.includes('OS10002') && text.includes('Cliente con un nombre')))
  await page.click('.ws-queue-row')
  await page.waitForSelector('.ws-standalone .ws-sheet')
  assert.equal(await page.$('.sc-tab-strip'), null)
  await page.click('[data-order-tool=photos]'); await page.waitForSelector('.sc-photos-modal')
  assert.ok(Math.abs(await page.$eval('.sc-photos-modal', node => node.getBoundingClientRect().height) - 844) < 2)
  await page.keyboard.press('Escape'); await page.waitForSelector('[role=dialog]', { hidden: true })
  await page.goBack({ waitUntil: 'domcontentloaded' }); await page.waitForSelector('.ws-queue-row')
  assert.equal(await page.$eval('.ws-search input', node => node.value), 'G22')
  for (const [width, height] of [[390, 844], [360, 640], [1600, 900], [1920, 1080]]) {
    await page.setViewport({ width, height })
    for (const dark of [false, true]) {
      await page.evaluate(dark => document.documentElement.classList.toggle('dark', dark), dark)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2), false)
      await settle(); await page.screenshot({ path: path.join(output, `taller-${width}-${dark ? 'oscuro' : 'claro'}.png`) })
    }
  }
  console.log('✓ Equipos repetidos identificados y regreso móvil conserva búsqueda y cola.')

  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
  await go('/ordenes'); await page.waitForSelector('.orders-mobile-row'); await click('Nueva orden')
  await page.waitForSelector('.sc-intake-form')
  await page.$eval('.sc-intake-form button[type=submit]', button => button.click())
  await page.waitForSelector('.sc-intake-error')
  assert.equal(await page.evaluate(() => document.activeElement.closest('[data-intake-field]')?.getAttribute('data-intake-field')), 'fullName')
  const firstError = await page.$eval('[data-intake-field=fullName]', node => ({ invalid: node.getAttribute('aria-invalid'), message: document.getElementById(node.getAttribute('aria-describedby'))?.textContent }))
  assert.equal(firstError.invalid, 'true'); assert.ok(firstError.message.includes('Ingresá el nombre'))
  await fill('[data-intake-field=fullName]', 'Cliente corregido')
  await page.waitForFunction(() => document.querySelector('[data-intake-field=fullName]').getAttribute('aria-invalid') === 'false')
  assert.equal(await page.evaluate(() => document.activeElement.closest('[data-intake-field]')?.getAttribute('data-intake-field')), 'fullName')
  await new Promise(resolve => setTimeout(resolve, 5200))
  assert.equal(await page.$('[data-notification=error]'), null)
  assert.ok(await page.$('.sc-intake-error'))
  for (const name of ['Celular', 'Tablet', 'Notebook / PC', 'Smart TV', 'Consola', 'Impresora', 'Otro']) {
    assert.equal(await page.$eval(`button[title="${name}"]`, node => node.textContent.trim().length > 0 && node.hasAttribute('aria-pressed')), true)
  }
  const modalHeight = await page.$eval('[role=dialog]', node => node.getBoundingClientRect().height)
  assert.ok(Math.abs(modalHeight - 844) < 2)
  await page.screenshot({ path: path.join(output, 'alta-errores-390.png') })
  await fill('[data-intake-field=dni]', '39000009')
  await fill('[data-intake-field=address]', 'Calle Prueba')
  await page.$$eval('.sc-intake-form label', labels => labels.find(node => node.querySelector('input[type=checkbox]') && node.textContent.includes('Sin medio de comunicación')).querySelector('input').click())
  await page.click('button[title=Otro]')
  await fill('[data-intake-field=customDeviceType]', 'Equipo de prueba')
  await fill('[data-intake-field=brand]', 'Motorola')
  await fill('[data-intake-field=model]', 'UX')
  await click('Sin observaciones', '[data-intake-field=conditions]')
  await click('Sin accesorios', '[data-intake-field=accessories]')
  await page.$$eval('.sc-intake-form label', labels => labels.find(node => node.querySelector('input[type=checkbox]') && node.textContent.includes('El cliente no dejó contraseña')).querySelector('input').click())
  await click('Revisión', '.sc-intake-form')
  await fill('[data-intake-field=issue]', 'Prueba de recuperación del formulario')
  await page.waitForFunction(() => !document.querySelector('.sc-intake-error'))
  let failedSaves = 0
  await page.setRequestInterception(true)
  page.on('request', request => {
    if (request.method() === 'POST' && request.url() === ui + '/api/orders') {
      failedSaves++
      request.respond({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'La orden cambió. Revisá sus datos.' }) })
    } else request.continue()
  })
  await page.$eval('.sc-intake-form button[type=submit]', button => button.click())
  await page.waitForFunction(() => document.querySelector('.sc-intake-server-error')?.textContent.includes('La orden cambió. Revisá sus datos.'))
  assert.equal(failedSaves, 1)
  assert.equal(await page.$eval('[data-intake-field=model]', node => node.value), 'UX')
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains('sc-intake-server-error')), true)
  await page.screenshot({ path: path.join(output, 'alta-error-servidor-390.png') })
  assert.deepEqual(errors, [])
  console.log('✓ Validación persistente, excepciones de teléfono/contraseña, foco correcto y toast que termina a5s.')
  console.log('✓ Error de servidor conserva su explicación y el borrador sin enviar una orden duplicada.')
} catch (error) {
  if (browser) { const pages = await browser.pages(); await pages.at(-1)?.screenshot({ path: path.join(output, 'fallo.png'), fullPage: true }).catch(() => {}) }
  throw error
} finally {
  await browser?.close()
  await prisma.order.deleteMany({ where: { customerId: { in: customerIds } } })
  await prisma.customer.deleteMany({ where: { id: { in: customerIds } } })
  await prisma.user.deleteMany({ where: { id: techId } })
  await prisma.$disconnect()
}
