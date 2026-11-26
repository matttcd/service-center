import fs from 'node:fs'
import path from 'node:path'
import net from 'node:net'
import { randomBytes } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import EmbeddedPostgres from 'embedded-postgres'

const root = process.cwd(), tools = path.join(root, 'tools')
const output = path.join(root, 'test-results/usability')
fs.mkdirSync(output, { recursive: true })
const integrationLog = path.join(output, 'integration.log')
fs.writeFileSync(integrationLog, '')
const build = JSON.parse(fs.readFileSync(path.join(root, 'release/last-build.json'), 'utf8'))
const temporary = fs.mkdtempSync(path.join(tools, 'usability-verify-'))
const freePort = () => new Promise((resolve, reject) => {
  const socket = net.createServer()
  socket.once('error', reject)
  socket.listen(0, '127.0.0.1', () => { const port = socket.address().port; socket.close(() => resolve(port)) })
})
for (const port of [8183, 5176]) await new Promise((resolve, reject) => {
  const socket = net.createServer()
  socket.once('error', () => reject(new Error(`El puerto de prueba ${port} ya está ocupado.`)))
  socket.listen(port, '127.0.0.1', () => socket.close(resolve))
})
const password = randomBytes(24).toString('hex'), pgPort = await freePort()
const database = new EmbeddedPostgres({
  databaseDir: path.join(temporary, 'postgres'), user: 'verify', password, port: pgPort,
  persistent: true, authMethod: 'scram-sha-256', initdbFlags: ['--encoding=UTF8', '--locale=C'],
  postgresFlags: ['-h', '127.0.0.1'], onLog: message => fs.appendFileSync(path.join(output, 'postgres.log'), String(message)), onError: message => console.error(String(message)),
})
const pgControl = process.platform === 'win32' ? (await import('@embedded-postgres/windows-x64')).pg_ctl : null
let windowsDatabaseStarted = false
const env = {
  ...process.env, SERVICE_CENTER_ENV_FILE: '', NODE_ENV: 'production', PORT: '8183', HOST: '127.0.0.1',
  DATABASE_URL: `postgresql://verify:${password}@127.0.0.1:${pgPort}/service_center_verify_usability`,
  DATA_DIR: path.join(temporary, 'data'), BROWSER_DATA_DIR: path.join(temporary, 'browser'),
  JWT_SECRET: randomBytes(48).toString('hex'), BACKUP_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  PRINT_TRANSPORT: 'bridge', PRINT_BRIDGE_TOKEN: randomBytes(32).toString('hex'), BACKUP_EXPORT_DIR: '',
  INITIAL_ADMIN_PASSWORD: 'Usability-verify-2026', VERIFICATION_INSTANCE: 'service-center-isolated-tests',
  VERIFY_URL: 'http://127.0.0.1:8183', UI_URL: 'http://127.0.0.1:5176', VITE_API_TARGET: 'http://127.0.0.1:8183',
  PUPPETEER_EXECUTABLE_PATH: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  PG_BIN_DIR: path.join(build.payload, 'runtime/pgsql/bin'),
}
const children = [], streams = []
const launch = (args, logName, options = {}) => {
  const log = fs.createWriteStream(path.join(output, logName))
  streams.push(log)
  const child = spawn(process.execPath, args, { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], ...options })
  child.stdout?.pipe(log); child.stderr?.pipe(log)
  children.push(child)
  return child
}
async function ready(url, child, health = false) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (child.exitCode !== null) throw new Error(`No arrancó ${url}; revisar test-results/usability.`)
    const response = await fetch(url).catch(() => null)
    if (response?.ok && (!health || (await response.json()).verification === env.VERIFICATION_INSTANCE)) return
    await delay(500)
  }
  throw new Error(`No respondió ${url}; revisar test-results/usability.`)
}
async function run(script) {
  const child = spawn(process.execPath, [script], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { fs.appendFileSync(integrationLog, chunk); process.stdout.write(chunk) })
  const [code] = await once(child, 'exit')
  if (code !== 0) throw new Error(`${script} terminó con código ${code}.`)
}
try {
  console.log('Inicializando base descartable para verificar usabilidad…')
  await database.initialise()
  if (pgControl) {
    // pg_ctl reduce el token de Windows antes de arrancar PostgreSQL.
    execFileSync(pgControl, ['-D', path.join(temporary, 'postgres'), '-l', path.join(output, 'postgres-server.log'), '-o', `-p ${pgPort} -h 127.0.0.1`, 'start', '-w', '-t', '30'], { windowsHide: true, stdio: 'ignore', timeout: 40000 })
    windowsDatabaseStarted = true
  } else await database.start()
  const setup = database.getPgClient('postgres', '127.0.0.1')
  try { await setup.connect(); await setup.query('CREATE DATABASE service_center_verify_usability') } finally { await setup.end() }
  const backend = launch(['server/start-production.js'], 'server.log')
  await ready(env.VERIFY_URL + '/api/health', backend, true)
  const frontend = launch(['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5176', '--strictPort'], 'frontend.log', {
    env: { ...env, NODE_ENV: 'development', VITE_CACHE_DIR: path.join(temporary, 'vite-cache') },
  })
  await ready(env.UI_URL, frontend)
  await run('tests/integration/order-sorting.mjs')
  await run('tests/integration/usability-browser.mjs')
  await run('tests/integration/external-pending-browser.mjs')
  const development = await fetch('http://127.0.0.1:5173/api/health', { signal: AbortSignal.timeout(2000) }).catch(() => null)
  if (development?.ok) await run('tests/integration/development-runtime.mjs')
  console.log('Verificación de usabilidad aprobada; capturas en test-results/usability.')
} catch (error) {
  const message = error?.message || 'No se pudo iniciar la base de prueba; revisar test-results/usability/postgres.log.'
  console.error(message); fs.appendFileSync(integrationLog, message + '\n'); process.exitCode = 1
} finally {
  for (const child of children.reverse()) {
    if (child.exitCode !== null || child.signalCode !== null) continue
    const exited = once(child, 'exit')
    if (child.connected && child.spawnargs.includes('server/start-production.js')) child.send('verification-shutdown')
    else child.kill('SIGTERM')
    await exited
  }
  for (const stream of streams) stream.end()
  if (windowsDatabaseStarted) execFileSync(pgControl, ['-D', path.join(temporary, 'postgres'), 'stop', '-m', 'fast', '-w', '-t', '20'], { windowsHide: true, stdio: 'ignore', timeout: 30000 })
  if (database.process?.exitCode === null) {
    const exited = once(database.process, 'exit')
    database.process.kill('SIGTERM'); await exited
    database.process = undefined
  }
  const resolved = path.resolve(temporary)
  if (path.dirname(resolved) !== tools || !path.basename(resolved).startsWith('usability-verify-')) {
    console.error('Ruta temporal fuera del entorno de pruebas; se conserva.'); process.exitCode = 1
  } else fs.rmSync(resolved, { recursive: true, force: true })
}
process.exit(process.exitCode || 0)
