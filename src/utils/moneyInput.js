export function formatMoneyInput(value) {
  if (value === '' || value == null) return ''
  const [whole, fraction] = String(value).split('.')
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (fraction === undefined ? '' : `,${fraction}`)
}

export function parseMoneyInput(text) {
  const cleaned = text.trim().replace(/^\$\s*/, '').replace(/\s/g, '').replace(/\./g, '')
  if (!/^\d*(?:,\d{0,2})?$/.test(cleaned)) return null
  if (!cleaned) return ''
  return cleaned.replace(/^0+(?=\d)/, '').replace(/^,/, '0,').replace(',', '.')
}
