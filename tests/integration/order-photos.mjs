import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { verifyCameraReturn } from './photo-camera-return.mjs'

const serverEntry = process.env.VERIFY_RELEASE_DIR ? pathToFileURL(path.join(process.env.VERIFY_RELEASE_DIR, 'server/index.js')) : new URL('../../server/index.js', import.meta.url)
const require = createRequire(serverEntry)
await import(pathToFileURL(require.resolve('./env.js')).href)
const { prisma } = await import(pathToFileURL(require.resolve('./db.js')).href)
const { postgresConnection, encryptBackupFile, decryptBackupFile } = await import(pathToFileURL(require.resolve('./backup-crypto.js')).href)
const sharp = (await import(pathToFileURL(require.resolve('sharp')).href)).default
const base = process.env.VERIFY_URL || 'http://127.0.0.1:8181'
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1):8181$/)
assert.equal(new URL(process.env.DATABASE_URL).pathname, '/service_center_verify')
assert.equal((await fetch(base + '/api/health').then(r => r.json())).verification, 'service-center-isolated-tests')
const pgEnv = { ...process.env, ...postgresConnection(process.env.DATABASE_URL) }
const pg = name => path.join(process.env.PG_BIN_DIR, name + (process.platform === 'win32' ? '.exe' : ''))
const output = path.resolve('test-results'); fs.mkdirSync(output, { recursive: true })
let token
const request = async (route, { method = 'GET', body, as = token, status = 200 } = {}) => {
  const response = await fetch(base + '/api' + route, { method, headers: { ...(as ? { Authorization: 'Bearer ' + as } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const data = await response.json()
  assert.equal(response.status, status, `${method} ${route}: ${JSON.stringify(data)}`)
  return data
}
const post = (route, body, options) => request(route, { method: 'POST', body, ...options })
const input = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#38566a' } }).png().toBuffer()
const upload = async (orderId, { id = randomUUID(), as = token, description = 'Pantalla rota al ingresar', status = 201 } = {}) => {
  const body = new FormData(); body.append('id', id); body.append('description', description); body.append('photo', new Blob([input], { type: 'image/png' }), 'ingreso.png')
  const response = await fetch(`${base}/api/orders/${orderId}/photos`, { method: 'POST', body, headers: { Authorization: 'Bearer ' + as } })
  const data = await response.json(); assert.equal(response.status, status, JSON.stringify(data)); return data.photo
}

try {
  const adminProfile = (await request('/auth/profiles')).profiles.find(user => user.role === 'admin')
  const adminLogin = await post('/auth/login', { profileId: adminProfile.id, password: 'Verification-admin-2026' })
  token = adminLogin.token
  const technician = (await post('/users', { name: 'Fotos técnico', role: 'tecnico', password: 'Photos-tech-2026' })).user
  const techLogin = await post('/auth/login', { profileId: technician.id, password: 'Photos-tech-2026' })
  const reception = (await post('/users', { name: 'Fotos recepción', role: 'recepcion', password: 'Photos-counter-2026' })).user
  const receptionLogin = await post('/auth/login', { profileId: reception.id, password: 'Photos-counter-2026' })
  const customer = await post('/customers', { fullName: 'Fotos de Prueba', dni: '33000999', phone: '1155559999', address: 'Calle de Prueba 123' })
  const createOrder = async () => (await post('/orders', { customerId: customer.id, brand: 'Samsung', model: 'Galaxy A15', deviceType: 'Celular', conditions: 'Apagado', accessories: 'Sin accesorios', noPin: true, diagnosisType: 'revision', issue: 'Registro fotográfico de prueba' })).order
  const order = await createOrder()
  await upload(order.id, { as: techLogin.token, status: 403 })
  await post(`/orders/${order.id}/status`, { status: 'en_revision', assignedTo: technician.id })
  const id = randomUUID()
  const photo = await upload(order.id, { id, as: techLogin.token })
  await upload(order.id, { id, as: techLogin.token, status: 200 })
  await upload(order.id, { id, as: techLogin.token, description: 'Otra descripción', status: 409 })
  assert.equal((await request(`/orders/${order.id}/photos`)).photos.length, 1)
  const imageResponse = await fetch(`${base}/api/orders/${order.id}/photos/${photo.id}/image`, { headers: { Authorization: 'Bearer ' + token } })
  assert.equal(imageResponse.status, 200)
  assert.equal(imageResponse.headers.get('content-type'), 'image/jpeg')
  const originalImage = Buffer.from(await imageResponse.arrayBuffer())
  assert.equal((await fetch(`${base}/api/orders/${order.id}/photos/${photo.id}/image`)).status, 401)
  const extra = await upload(order.id, { as: receptionLogin.token })
  await request(`/orders/${order.id}/photos/${photo.id}`, { method: 'DELETE', as: receptionLogin.token, status: 403 })
  await request(`/orders/${order.id}/photos/${extra.id}`, { method: 'DELETE', as: receptionLogin.token })
  const crowded = await createOrder()
  for (let index = 0; index < 9; index++) await upload(crowded.id)
  const concurrent = await Promise.all([0, 1].map(async () => {
    const body = new FormData(); body.append('id', randomUUID()); body.append('photo', new Blob([input], { type: 'image/png' }), 'foto.png')
    return (await fetch(`${base}/api/orders/${crowded.id}/photos`, { method: 'POST', body, headers: { Authorization: 'Bearer ' + token } })).status
  }))
  assert.deepEqual(concurrent.sort(), [201, 409])
  assert.equal((await request(`/orders/${crowded.id}/photos`)).photos.length, 10)
  await request(`/orders/${crowded.id}`, { method: 'DELETE' })
  await request(`/orders/${crowded.id}/photos`, { status: 404 })
  await post(`/trash/orders/${crowded.id}/restore`)
  assert.equal((await request(`/orders/${crowded.id}/photos`)).photos.length, 10)
  console.log('✓ Fotos reales: autor, permisos, reintentos, contenido autenticado, límite concurrente y papelera.')

  if (process.argv.includes('--browser')) {
    const puppeteer = (await import(pathToFileURL(require.resolve('puppeteer')).href)).default
    const browser = await puppeteer.launch({ executablePath: process.env.PHOTOS_BROWSER_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
    const fixture = path.join(output, 'photo-input.png'); fs.writeFileSync(fixture, input)
    try {
      for (const [name, login, viewport] of [['desktop', adminLogin, { width: 1600, height: 900 }], ['mobile', techLogin, { width: 390, height: 844, isMobile: true, hasTouch: true }]]) {
        const page = await browser.newPage()
        const errors = []; page.on('pageerror', error => errors.push(error.message))
        const imageRequests = []; page.on('request', req => { if (/\/photos\/[^/]+\/(image|thumbnail)$/.test(req.url())) imageRequests.push(req.url()) })
        await page.setViewport(viewport)
        await page.evaluateOnNewDocument(login => localStorage.setItem('service_session_v1', JSON.stringify(login)), login)
        await page.setRequestInterception(true)
        page.on('request', req => { if (req.url().startsWith(base) || req.url().startsWith('blob:') || req.url().startsWith('data:')) req.continue(); else req.abort() })
        // The real server keeps SSE open; wait for the rendered order instead.
        await page.goto(`${base}/ordenes/${order.id}`, { waitUntil: 'domcontentloaded' })
        const click = async (label, selector = 'button') => {
          await page.waitForFunction((label, selector) => [...document.querySelectorAll(selector)].some(node => node.textContent.trim() === label && !node.disabled && node.getClientRects().length), {}, label, selector)
          const handle = await page.evaluateHandle((label, selector) => [...document.querySelectorAll(selector)].find(node => node.textContent.trim() === label && !node.disabled && node.getClientRects().length), label, selector)
          await handle.asElement().click(); await handle.dispose()
        }
        await page.waitForSelector('.ws-tools')
        assert.equal(imageRequests.length, 0, 'La cola no debe descargar imágenes sin abrir Fotos.')
        await page.click('[data-order-tool=photos]')
        await page.waitForSelector('.sc-photo-grid img')
        assert.equal(imageRequests.some(url => url.endsWith('/image')), false)
        assert.equal(await page.$('input[capture]'), null)
        assert.equal(await page.$$eval('input[type=file]', nodes => nodes.length), 1)
        await (await page.$('input[type=file][multiple]')).uploadFile(fixture)
        await page.type('.sc-photo-pending textarea', `Detalle ${name}`)
        if (name === 'mobile') await verifyCameraReturn(page)
        await click('Subir foto')
        await page.waitForSelector('.sc-photo-pending', { hidden: true })
        await page.waitForFunction(() => document.querySelector('.sc-photo-grid').textContent.includes('Detalle'))
        assert.equal(await page.$$eval('.sc-photo-actions [aria-haspopup=menu]', nodes => nodes.length) > 0, true)
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'La vista móvil no debe desbordarse.')
        await page.screenshot({ path: path.join(output, `order-photos-${name}.png`), fullPage: true })
        await page.click('.sc-photo-open')
        await page.waitForSelector('.sc-photo-viewer img')
        assert.ok(imageRequests.some(url => url.endsWith('/image')))
        await page.click('.sc-photo-viewer [aria-label="Cerrar"]')
        await page.click('.sc-photos-modal [aria-label="Cerrar"]')
        await page.waitForSelector('.sc-photos-modal', { hidden: true })
        assert.deepEqual(errors, [])
        await page.close()
      }
    } finally { await browser.close() }
    console.log('✓ Galería en 1600×900 y celular: selector, carga, miniaturas, ampliación y tráfico exclusivamente local.')
  }

  const baseline = await post('/backups')
  const photosBefore = await prisma.orderPhoto.count()
  const raw = path.join(output, 'photos-restore-source.dump')
  const backupDir = path.join(process.env.DATA_DIR, 'backups')
  await decryptBackupFile(path.join(backupDir, baseline.name), raw, process.env.BACKUP_ENCRYPTION_KEY)
  fs.truncateSync(raw, fs.statSync(raw).size - 100)
  execFileSync(pg('pg_restore'), ['--list', raw], { env: pgEnv, windowsHide: true, stdio: 'pipe' })
  const brokenName = `db-${Date.now() + 10000}.dump`
  await encryptBackupFile(raw, path.join(backupDir, brokenName), process.env.BACKUP_ENCRYPTION_KEY)
  await post(`/backups/${brokenName}/restore`, {}, { status: 400 })
  assert.equal(await prisma.orderPhoto.count(), photosBefore)
  console.log('✓ Una restauración con archivo incompleto falla y conserva las fotos existentes.')

  if (process.argv.includes('--large-backup')) {
    const noisy = await sharp(randomBytes(2000 * 1500 * 3), { raw: { width: 2000, height: 1500, channels: 3 } }).jpeg({ quality: 80 }).toBuffer()
    assert.ok(noisy.length < 2 * 1024 * 1024)
    const needed = Math.ceil(270 * 1024 * 1024 / noisy.length)
    let inserted = 0
    while (inserted < needed) {
      const bulk = await prisma.order.create({ data: { customerId: customer.id, orderNumber: `PHOTO-BULK-${inserted}`, pattern: [] } })
      const count = Math.min(10, needed - inserted)
      await prisma.orderPhoto.createMany({ data: Array.from({ length: count }, () => ({ id: randomUUID(), orderId: bulk.id, image: noisy, thumbnail: input, width: 2000, height: 1500, size: noisy.length, hash: createHash('sha256').update(noisy).digest('hex') })) })
      inserted += count
    }
    const large = await post('/backups')
    assert.ok(fs.statSync(path.join(backupDir, large.name)).size > 256 * 1024 * 1024)
    const before = await prisma.orderPhoto.count()
    await prisma.orderPhoto.deleteMany({ where: { orderId: order.id } })
    await post(`/backups/${large.name}/restore`)
    assert.equal(await prisma.orderPhoto.count(), before)
    console.log('✓ Respaldo cifrado superior a 256 MB creado y restaurado con fotos completas.')
  }
  await post(`/backups/${baseline.name}/restore`)
  assert.equal(await prisma.orderPhoto.count(), photosBefore)
  const restoredPhoto = await prisma.orderPhoto.findUnique({ where: { id: photo.id } })
  assert.ok(Buffer.from(restoredPhoto.image).equals(originalImage))
  assert.equal(restoredPhoto.byName, technician.name)

  // Construct an actual pre-photo schema archive ONLY in the verified disposable DB.
  await prisma.$transaction(async db => {
    await db.$executeRawUnsafe('DROP TABLE "OrderPhoto"')
    await db.$executeRaw`DELETE FROM "_prisma_migrations" WHERE migration_name = '20261123000000_order_photos'`
  })
  execFileSync(pg('pg_dump'), ['--format=custom', '--file', raw], { env: pgEnv, windowsHide: true })
  const oldName = `db-${Date.now() + 20000}.dump`
  await encryptBackupFile(raw, path.join(backupDir, oldName), process.env.BACKUP_ENCRYPTION_KEY)
  await post(`/backups/${baseline.name}/restore`)
  assert.equal(await prisma.orderPhoto.count(), photosBefore)
  await post(`/backups/${oldName}/restore`)
  assert.equal((await request(`/orders/${order.id}/photos`)).photos.length, 0)
  assert.equal((await request(`/orders/${order.id}`)).order.model, 'Galaxy A15')
  assert.equal(await prisma.orderPhoto.count(), 0)
  console.log('✓ Respaldo anterior a fotos: restauración y migración correctas; órdenes conservadas y galería vacía.')
} finally { await prisma.$disconnect() }
