import { Prisma } from '@prisma/client'
import { ORDER_STATUS_LABEL } from '../shared/fsm.js'
import { normalizeDni } from '../shared/identifiers.js'
import { orderDateRange } from './validation.js'

// Explicit folding also works on Windows and verification clusters without ICU collations.
const spanishText = expression => Prisma.sql`replace(lower(translate(${expression}, 'áàäâéèëêíìïîóòöôúùüûÁÀÄÂÉÈËÊÍÌÏÎÓÒÖÔÚÙÜÛÑ', 'aaaaeeeeiiiioooouuuuaaaaeeeeiiiioooouuuuñ')), 'ñ', 'n~') COLLATE "C"`
const statusLabel = Prisma.sql`CASE "status" ${Prisma.join(Object.entries(ORDER_STATUS_LABEL).map(([key, label]) => Prisma.sql`WHEN ${key} THEN ${label}`), ' ')} ELSE "status" END`
const sortExpressions = {
  orderNumber: [Prisma.sql`regexp_replace("orderNumber", '[0-9]+$', '') COLLATE "C"`, Prisma.sql`substring("orderNumber" from '[0-9]+$')::numeric`],
  customerName: [spanishText(Prisma.sql`"customerName"`)],
  model: [spanishText(Prisma.sql`"brand"`), spanishText(Prisma.sql`"model"`)],
  diagnosisType: [spanishText(Prisma.sql`CASE WHEN "isLegacy" THEN 'Equipo anterior' WHEN "diagnosisType" = 'revision' THEN 'Revisión' ELSE 'Reparación' END`)],
  price: [Prisma.sql`"price"`],
  status: [spanishText(statusLabel)],
  notified: [Prisma.sql`"notified"`],
  createdAt: [Prisma.sql`"createdAt"`],
}

export function orderListQuery(params) {
  const sortKey = params.sortKey === undefined ? 'createdAt' : params.sortKey
  const sortDir = params.sortDir === undefined ? 'desc' : params.sortDir
  if (typeof sortKey !== 'string' || !Object.hasOwn(sortExpressions, sortKey) || !['asc', 'desc'].includes(sortDir)) {
    throw Object.assign(new Error('Ordenación inválida.'), { status: 400 })
  }
  const { status, q, from, to, brand, deviceType, customerId, onlyNotNotified, onlyNotified, onlyNotConfirmed } = params
  const limit = Math.max(1, Math.min(1000, Math.floor(Number(params.limit) || 50)))
  const offset = Math.max(0, Math.floor(Number(params.offset) || 0))
  const filters = [Prisma.sql`o."deletedAt" IS NULL`]
  if (customerId) filters.push(Prisma.sql`o."customerId" = ${String(customerId)}`)
  if (brand && brand !== 'all') filters.push(Prisma.sql`o."brand" = ${brand}`)
  if (deviceType && deviceType !== 'all') filters.push(Prisma.sql`o."deviceType" = ${deviceType}`)
  if (from || to) {
    const range = orderDateRange(from, to)
    if (range.gte) filters.push(Prisma.sql`o."createdAt" >= ${range.gte}`)
    if (range.lt) filters.push(Prisma.sql`o."createdAt" < ${range.lt}`)
  }
  let filteredStatus = status && status !== 'all' ? status : null
  let notified
  if (onlyNotNotified === '1') notified = false
  if (onlyNotified === '1') notified = true
  if (notified !== undefined) {
    filters.push(Prisma.sql`o."notified" = ${notified}`)
    if (!filteredStatus) filteredStatus = ['presupuesto', 'terminado']
  }
  if (onlyNotConfirmed === '1') {
    filters.push(Prisma.sql`o."confirmed" = false`)
    filteredStatus = 'presupuesto'
  }
  if (Array.isArray(filteredStatus)) filters.push(Prisma.sql`o."status" IN (${Prisma.join(filteredStatus)})`)
  else if (filteredStatus) filters.push(Prisma.sql`o."status" = ${filteredStatus}`)

  const query = String(q || '').trim().toLowerCase()
  if (query) {
    const contains = `%${query}%`
    const search = [Prisma.sql`o."orderNumber" ILIKE ${contains}`, Prisma.sql`o."brand" ILIKE ${contains}`, Prisma.sql`o."model" ILIKE ${contains}`, Prisma.sql`c."fullName" ILIKE ${contains}`]
    const dni = normalizeDni(query)
    if (/^\d+$/.test(dni)) search.push(Prisma.sql`c."dni" LIKE ${`%${dni}%`}`)
    filters.push(Prisma.sql`(${Prisma.join(search, ' OR ')})`)
  }
  const direction = Prisma.raw(sortDir.toUpperCase())
  const ordering = sortExpressions[sortKey].map(expression => Prisma.sql`${expression} ${direction} NULLS LAST`)
  ordering.push(Prisma.sql`"createdAt" DESC`, Prisma.sql`"id" ASC`)

  // Count and page use the same filtered snapshot; only page IDs leave PostgreSQL.
  return Prisma.sql`WITH filtered AS (
    SELECT o."id", o."orderNumber", o."brand", o."model", o."diagnosisType", o."isLegacy",
      o."price", o."status", o."notified", o."createdAt", c."fullName" AS "customerName"
    FROM "Order" o JOIN "Customer" c ON c."id" = o."customerId"
    WHERE ${Prisma.join(filters, ' AND ')}
  )
  SELECT ARRAY(SELECT "id" FROM filtered ORDER BY ${Prisma.join(ordering)} LIMIT ${limit} OFFSET ${offset}) AS ids,
    (SELECT count(*)::integer FROM filtered) AS total`
}
