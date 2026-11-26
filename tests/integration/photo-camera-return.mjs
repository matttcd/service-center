import assert from 'node:assert/strict'

export async function verifyCameraReturn(page) {
  await page.evaluate(() => { window.__photoCameraReturn = true })
  const refreshed = page.waitForResponse(response => response.url().endsWith('/api/bootstrap') && response.ok())
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
  })
  await refreshed
  await page.waitForFunction(() => window.__photoCameraReturn === true && document.querySelector('.sc-photo-pending textarea')?.value, { timeout: 4000 })
  assert.equal(await page.$eval('.sc-photo-pending input, .sc-photo-pending textarea', node => !!node.value), true)
}
