import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { execFileSync, prisma } = vi.hoisted(() => ({
  execFileSync: vi.fn(),
  prisma: { $queryRaw: vi.fn() },
}))
vi.mock('node:child_process', () => ({ execFileSync }))
vi.mock('../../server/db.js', () => ({ prisma }))
import { ensureSchema } from '../../server/migrations.js'

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('DATA_DIR', path.resolve('tools/migration-data'))
})
afterEach(() => vi.unstubAllEnvs())

it('uses writable data storage for the Prisma cache during startup', async () => {
  prisma.$queryRaw.mockResolvedValue([{ tablename: '_prisma_migrations' }])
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
