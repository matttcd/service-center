import assert from 'node:assert/strict'
import puppeteer from '../../server/node_modules/puppeteer/lib/puppeteer/puppeteer.js'

const base = process.env.DEV_UI_URL || 'http://127.0.0.1:5173'
assert.match(base, /^http:\/\/(127\.0\.0\.1|localhost|192\.168\.0\.88):5173$/)
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] })
try {
  const page = await browser.newPage(), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(base + '/login', { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => !!document.querySelector('#root button'), { timeout: 10000 }).catch(() => {})
  assert.deepEqual(errors, [], 'El servidor de desarrollo debe arrancar sin errores de React.')
  assert.ok(await page.$('#root button'), 'Debe renderizar el acceso al sistema.')
  console.log('✓ Desarrollo: acceso renderizado sin errores de React.')
} finally { await browser.close() }
