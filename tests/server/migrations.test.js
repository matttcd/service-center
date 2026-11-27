import path from 'node:path'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { execFileSync, prisma } = vi.hoisted(() => ({
  execFileSync: vi.fn(),
  prisma: { $queryRaw: vi.fn() },
}))
vi.mock('node:child_process', () => ({ execFileSync }))
vi.mock('../../server/db.js', () => ({ prisma }))
import { ensureSchema } from '../../server/migrations.js'

const migrations = fs.readdirSync('server/prisma/migrations', { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => ({
  migration_name: entry.name,
  checksum: createHash('sha256').update(fs.readFileSync(path.join('server/prisma/migrations', entry.name, 'migration.sql'))).digest('hex'),
  finished_at: new Date('2026-11-27T12:00:00Z'), rolled_back_at: null,
}))

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('DATA_DIR', path.resolve('tools/migration-data'))
})
afterEach(() => vi.unstubAllEnvs())

it('starts without the Prisma CLI when every bundled migration is applied with the same SQL', async () => {
  prisma.$queryRaw.mockResolvedValueOnce([{ tablename: '_prisma_migrations' }]).mockResolvedValueOnce(migrations)
  await ensureSchema()
  expect(execFileSync).not.toHaveBeenCalled()
})

it.each(['missing', 'changed', 'failed', 'unknown', 'duplicate', 'rolled-back-only'])('keeps Prisma migration validation for a %s history', async condition => {
  let history = migrations.map(row => ({ ...row }))
  if (condition === 'missing') history.pop()
  if (condition === 'changed') history[0].checksum = '0'.repeat(64)
  if (condition === 'failed') history[0].finished_at = null
  if (condition === 'unknown') history.push({ ...history[0], migration_name: '20990101000000_future' })
  if (condition === 'duplicate') history.push({ ...history[0] })
  if (condition === 'rolled-back-only') history[0].rolled_back_at = new Date()
  prisma.$queryRaw.mockResolvedValueOnce([{ tablename: '_prisma_migrations' }]).mockResolvedValueOnce(history)
  await ensureSchema()
  expect(execFileSync).toHaveBeenCalledOnce()
  expect(execFileSync.mock.calls[0][1].slice(1)).toEqual(['migrate', 'deploy'])
})

it('accepts Git LF/CRLF variants without changing stored migration records', async () => {
  const history = migrations.map(row => {
    const sql = fs.readFileSync(path.join('server/prisma/migrations', row.migration_name, 'migration.sql'), 'utf8').replace(/\r\n/g, '\n').replace(/\n/g, '\r\n')
    return { ...row, checksum: createHash('sha256').update(sql).digest('hex') }
  })
  prisma.$queryRaw.mockResolvedValueOnce([{ tablename: '_prisma_migrations' }]).mockResolvedValueOnce(history)
  await ensureSchema()
  expect(execFileSync).not.toHaveBeenCalled()
})

it('ignores a rolled-back attempt when a successful migration superseded it', async () => {
  prisma.$queryRaw.mockResolvedValueOnce([{ tablename: '_prisma_migrations' }]).mockResolvedValueOnce([...migrations, { ...migrations[0], finished_at: null, rolled_back_at: new Date() }])
  await ensureSchema()
  expect(execFileSync).not.toHaveBeenCalled()
})

it('stops startup when migration history cannot be read', async () => {
  prisma.$queryRaw.mockResolvedValueOnce([{ tablename: '_prisma_migrations' }]).mockRejectedValueOnce(new Error('history unavailable'))
  await expect(ensureSchema()).rejects.toThrow('history unavailable')
  expect(execFileSync).not.toHaveBeenCalled()
})

it.each(['provider = "sqlite"', '', 'unrecognized lock'])('keeps Prisma validation for an incompatible migration lock: %s', async lock => {
  prisma.$queryRaw.mockResolvedValueOnce([{ tablename: '_prisma_migrations' }]).mockResolvedValueOnce(migrations)
  const readFileSync = fs.readFileSync
  const read = vi.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => String(file).endsWith('migration_lock.toml') ? lock : readFileSync(file, ...args))
  try {
    await ensureSchema()
    expect(execFileSync).toHaveBeenCalledOnce()
  } finally { read.mockRestore() }
})

it('uses writable data storage for the Prisma cache during startup', async () => {
  prisma.$queryRaw.mockResolvedValueOnce([{ tablename: '_prisma_migrations' }]).mockResolvedValueOnce([])
  await ensureSchema()
  expect(execFileSync).toHaveBeenCalledOnce()
  expect(execFileSync.mock.calls[0][2].env.CACHE_DIR).toBe(path.join(process.env.DATA_DIR, '.cache'))
})

it('uses the same writable cache while adopting a legacy database', async () => {
  prisma.$queryRaw.mockResolvedValue([{ tablename: 'Order' }])
  await ensureSchema()
  expect(execFileSync).toHaveBeenCalledTimes(3)
  for (const [, , options] of execFileSync.mock.calls) {
    expect(options.env.CACHE_DIR).toBe(path.join(process.env.DATA_DIR, '.cache'))
  }
})

it('stops startup when a migration fails', async () => {
  prisma.$queryRaw.mockResolvedValue([])
  execFileSync.mockImplementation(() => { throw new Error('migration failed') })
  await expect(ensureSchema()).rejects.toThrow('migration failed')
})

it('adopts an exact current schema whose backup lost migration records', async () => {
  prisma.$queryRaw.mockResolvedValue([{ tablename: 'Order' }])
  execFileSync.mockImplementationOnce(() => { throw Object.assign(new Error('schema differs'), { status: 2 }) })
  await ensureSchema()
  const args = execFileSync.mock.calls.map((call) => call[1].slice(1))
  expect(args[1]).toContain('prisma/schema.prisma')
  expect(args.filter((call) => call[1] === 'resolve').map((call) => call.at(-1))).toEqual([
    '20261019000000_initial', '20261026000000_workspace_ui', '20261030000000_intake_contact', '20261120000000_legacy_orders', '20261123000000_order_photos', '20261123010000_budget_destination', '20261124000000_reception_parts_notifications',
  ])
  expect(args.at(-1)).toEqual(['migrate', 'deploy'])
})

it('does not mark migrations applied when neither known schema matches', async () => {
  prisma.$queryRaw.mockResolvedValue([{ tablename: 'Order' }])
  execFileSync.mockImplementation(() => { throw Object.assign(new Error('schema differs'), { status: 2 }) })
  await expect(ensureSchema()).rejects.toThrow('schema differs')
  expect(execFileSync.mock.calls.some((call) => call[1].includes('resolve'))).toBe(false)
})
