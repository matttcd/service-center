import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'

const base = process.env.VERIFY_URL || 'http://127.0.0.1:8181'
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1):818[123]$/)
assert.equal((await fetch(`${base}/api/health`).then(r => r.json())).verification, 'service-center-isolated-tests')
assert.ok(process.env.SERVICE_CENTER_ENV_FILE)
const profiles = (await fetch(`${base}/api/auth/profiles`).then(r => r.json())).profiles
const login = async (profileId, password, status = 200) => {
  const response = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profileId, password }) })
  assert.equal(response.status, status)
  return response.json()
}
const session = await login(profiles.find(p => p.role === 'admin').id, 'Verification-admin-2026')
const create = async (name, role) => {
  const response = await fetch(`${base}/api/users`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ name, role, password: 'Recovery-before-2026' }) })
  assert.equal(response.status, 200)
  return (await response.json()).user
}
const admin = await create('Perfil Recuperación', 'admin')
const technician = await create('Perfil Sin Recuperación', 'tecnico')
const password = 'Recuperación-por-perfil-2026'
const cli = (mode, profileId, status = 0) => {
  const response = spawnSync(process.execPath, ['server/admin-recovery-cli.js', mode], { env: process.env, input: JSON.stringify({ profileId, passwordBase64: Buffer.from(password).toString('base64') }), encoding: 'utf8', windowsHide: true, timeout: 30000 })
  assert.equal(response.status, status, response.stderr)
  assert.equal(response.stdout.includes(password), false)
  return JSON.parse(response.stdout)
}
assert.equal(cli('reset', technician.id, 1).changed, false)
assert.equal(cli('reset', 'missing', 1).changed, false)
assert.deepEqual(cli('reset', admin.id), { ok: true, changed: true, loginStatus: 200, needsRestart: false })
await login(admin.id, 'Recovery-before-2026', 401)
assert.equal((await login(admin.id, password)).user.id, admin.id)
assert.equal((await login(session.user.id, 'Verification-admin-2026')).user.id, session.user.id)
assert.equal(cli('verify', admin.id).changed, false)
console.log('Recuperación por perfil verificada: elige administrador, excluye técnicos y conserva los otros perfiles.')
