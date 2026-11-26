import assert from 'node:assert/strict'
import path from 'node:path'
import puppeteer from '../../server/node_modules/puppeteer/lib/puppeteer/puppeteer.js'

const base = process.env.VERIFY_URL || 'http://127.0.0.1:8181'
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1):818[123]$/)
assert.equal((await fetch(`${base}/api/health`).then(r => r.json())).verification, 'service-center-isolated-tests')
const request = async (route, method = 'GET', body, token, expected = 200) => {
  const response = await fetch(`${base}/api${route}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const result = await response.json()
  assert.equal(response.status, expected, `${method} ${route}: ${JSON.stringify(result)}`)
  return result
}
const adminProfile = (await fetch(`${base}/api/auth/profiles`).then(response => response.json())).profiles.find(profile => profile.role === 'admin')
const login = await request('/auth/login', 'POST', { profileId: adminProfile.id, password: 'Verification-admin-2026' })
const profile = await request('/users', 'POST', { name: 'Perfil Para Editar', password: 'Profile-before-2026', role: 'tecnico' }, login.token)
const oldProfileSession = await request('/auth/login', 'POST', { profileId: profile.id, password: 'Profile-before-2026' })
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage()
page.setDefaultTimeout(15000)
const errors = []
page.on('pageerror', error => errors.push(error.message))
const fill = async (selector, text) => { await page.$eval(selector, node => { node.focus(); node.select() }); await page.keyboard.type(text) }
const click = async (text, root = '[role=dialog]') => {
  await page.waitForFunction((text, root) => [...document.querySelectorAll(`${root} button`)].some(node => node.textContent.trim() === text && !node.disabled), {}, text, root)
  const handle = await page.evaluateHandle((text, root) => [...document.querySelectorAll(`${root} button`)].find(node => node.textContent.trim() === text && !node.disabled), text, root)
  await handle.asElement().focus(); await page.keyboard.press('Enter'); await handle.dispose()
}
const open = async (name) => { await page.click(`[aria-label="Editar perfil de ${name}"]`); await page.waitForSelector('#profile-name') }
const save = async () => { await click('Guardar cambios'); await page.waitForSelector('[role=dialog]', { hidden: true }) }
try {
  await page.evaluateOnNewDocument(session => localStorage.setItem('service_session_v1', JSON.stringify(session)), login)
  await page.setViewport({ width: 1366, height: 900 })
  await page.goto(`${base}/usuarios`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector(`[aria-label="Editar perfil de ${profile.user.name}"]`)
  await open(profile.user.name)
  assert.equal(await page.$eval('#profile-password', node => node.value), '')
  assert.equal(await page.$eval('#profile-role', node => node.disabled), true)
  await fill('#profile-name', 'Perfil Renombrado')
  await save()
  await request('/auth/login', 'POST', { profileId: profile.id, password: 'Profile-before-2026' })
  await open('Perfil Renombrado')
  await fill('#profile-password', 'corta')
  await click('Guardar cambios')
  assert.ok(await page.$('#profile-password'), 'La validación conserva la edición')
  await fill('#profile-password', 'Profile-after-2026')
  await page.setViewport({ width: 390, height: 844 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2), false)
  await page.screenshot({ path: path.resolve('test-results/profile-edit-mobile.png') })
  await save()
  await request('/auth/login', 'POST', { profileId: profile.id, password: 'Profile-before-2026' }, undefined, 401)
  const updated = await request('/auth/login', 'POST', { profileId: profile.id, password: 'Profile-after-2026' })
  assert.equal(updated.user.name, 'Perfil Renombrado')
  await request('/bootstrap', 'GET', undefined, oldProfileSession.token, 401)
  await page.setViewport({ width: 1366, height: 900 })
  await page.goto(`${base}/clientes`, { waitUntil: 'domcontentloaded' })
  await click('Nuevo cliente', 'body')
  await page.waitForSelector('[placeholder="Ej: Ana Martínez"]')
  assert.equal(await page.$('[type=email]'), null)
  await fill('[placeholder="Ej: Ana Martínez"]', 'Cliente Telefónico')
  await fill('[placeholder="12345678"]', '30123599')
  const createdResponse = page.waitForResponse(response => response.url().endsWith('/api/customers') && response.request().method() === 'POST')
  await click('Crear cliente')
  const createdRequest = await createdResponse
  assert.equal('email' in JSON.parse(createdRequest.request().postData()), false)
  const created = await createdRequest.json()
  assert.equal('email' in created.customer, false)
  await page.waitForSelector('[role=dialog]', { hidden: true })
  await page.evaluate(() => {
    const create = URL.createObjectURL
    URL.createObjectURL = blob => { blob.text().then(text => { window.exportedCsv = text }); return create(blob) }
    const click = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () { if (!this.download) click.call(this) }
  })
  await click('Exportar CSV', 'body')
  await page.waitForFunction(() => window.exportedCsv)
  assert.ok(!/Email|Correo|@/.test(await page.evaluate(() => window.exportedCsv)))
  await page.goto(`${base}/clientes/${created.id}`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.querySelector('h1')?.textContent === 'Cliente Telefónico')
  assert.ok(!/Correo|Email|Sin email/.test(await page.$eval('main', node => node.textContent)))
  await page.goto(`${base}/usuarios`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector(`[aria-label="Editar perfil de ${login.user.name}"]`)
  await open(login.user.name)
  await fill('#profile-name', 'Administrador Editado')
  await fill('#profile-password', 'Admin-after-edit-2026')
  await save()
  await page.waitForFunction(() => location.pathname === '/login')
  assert.equal(await page.evaluate(() => localStorage.getItem('service_session_v1')), null)
  const renewed = await request('/auth/login', 'POST', { profileId: login.user.id, password: 'Admin-after-edit-2026' })
  assert.equal(renewed.user.name, 'Administrador Editado')
  assert.equal((await request('/bootstrap', 'GET', undefined, renewed.token)).user.name, renewed.user.name)
  await request('/bootstrap', 'GET', undefined, login.token, 401)
  assert.deepEqual(errors, [])
  console.log('Perfiles y clientes: acceso por perfil, edición, alta y CSV sin correo, móvil y contraseñas verificados.')
} catch (error) {
  await page.screenshot({ path: path.resolve('test-results/profile-edit-failure.png') })
  throw error
} finally { await browser.close() }
