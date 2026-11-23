import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import sharp from 'sharp'

const appUrl = process.env.APP_URL || 'http://127.0.0.1:3091'
const debugUrl = process.env.CDP_URL || 'http://127.0.0.1:9223'
const screenshotDir = process.env.SCREENSHOT_DIR ? resolve(process.env.SCREENSHOT_DIR) : undefined

async function waitForValue(read, label, timeout = 20000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    try {
      const value = await read()
      if (value) return value
    } catch {}
    await new Promise(resolvePromise => setTimeout(resolvePromise, 150))
  }
  throw new Error(`Timed out waiting for ${label}`)
}

const targets = await waitForValue(
  async () => {
    const response = await fetch(`${debugUrl}/json/list`)
    if (!response.ok) return undefined
    const pages = await response.json()
    return pages.find(item => item.type === 'page') ? pages : undefined
  },
  'Chrome DevTools target',
)
const page = targets.find(item => item.type === 'page')
const socket = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((resolvePromise, reject) => {
  socket.addEventListener('open', resolvePromise, { once: true })
  socket.addEventListener('error', reject, { once: true })
})

let id = 0
const pending = new Map()
const browserErrors = []
socket.addEventListener('message', event => {
  const message = JSON.parse(event.data)
  if (message.method === 'Runtime.exceptionThrown') browserErrors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text)
  if (message.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(message.params.type)) {
    browserErrors.push(message.params.args.map(arg => arg.description ?? arg.value).join(' '))
  }
  const waiter = pending.get(message.id)
  if (!waiter) return
  pending.delete(message.id)
  message.error ? waiter.reject(new Error(message.error.message)) : waiter.resolve(message.result)
})
const send = (method, params = {}) => new Promise((resolvePromise, reject) => {
  const requestId = ++id
  pending.set(requestId, { resolve: resolvePromise, reject })
  socket.send(JSON.stringify({ id: requestId, method, params }))
})
const evaluate = async expression => {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text)
  return result.result.value
}

await send('Page.enable')
await send('Runtime.enable')
await send('Page.navigate', { url: appUrl })
await waitForValue(() => evaluate(`document.readyState === 'complete'`), 'page load')
try {
  await waitForValue(() => evaluate(`Boolean(document.querySelector('[data-usage-stats].us-nav'))`), 'sidebar entry')
} catch (error) {
  const pageText = await evaluate(`document.body.innerText.slice(0, 1200)`)
  throw new Error(`${error.message}\n${pageText}\n${browserErrors.join('\n')}`, { cause: error })
}
const previewNotice = `[...document.querySelectorAll('[role="dialog"]')].find(dialog => /^(内测声明|预览版说明)/.test(dialog.innerText.trim()))`
const dismissPreview = () => waitForValue(() => evaluate(`(() => {
  const notice = ${previewNotice}
  if (!notice) return true
  const button = [...notice.querySelectorAll('button')].find(node => node.innerText.trim() === '继续')
  if (button && !button.disabled) button.click()
  return false
})()`), 'Harness preview notice to close')
await dismissPreview()
await evaluate(`document.querySelector('[data-usage-stats].us-nav').click()`)
await waitForValue(() => evaluate(`document.querySelectorAll('.us-card').length === 6`), 'dashboard')
await dismissPreview()

const report = await evaluate(`(() => {
  const columns = [...document.querySelectorAll('.us-bar-column')]
  const zeroColumns = columns.filter(column => !column.querySelector('.us-bar-segment'))
  const shell = document.querySelector('.us-shell')
  return {
    cards: document.querySelectorAll('.us-card').length,
    dateInputs: document.querySelectorAll('input[type="date"]').length,
    selects: document.querySelectorAll('.us-select').length,
    trendColumns: columns.length,
    zeroColumns: zeroColumns.length,
    zeroHitTargets: zeroColumns.filter(column => column.querySelector('.us-bar-hit')).length,
    visibleHitTargets: document.querySelectorAll('.us-bar-hit').length,
    callRows: document.querySelectorAll('.us-calls-table tbody tr').length,
    retentionLabel: document.querySelector('.us-calls-max-records .us-select-trigger')?.textContent?.trim(),
    fontFamily: getComputedStyle(shell).fontFamily,
    overflowX: getComputedStyle(document.querySelector('.us-chart-scroll')).overflowX,
  }
})()`)

if (report.cards !== 6 || report.dateInputs !== 0 || report.selects !== 6 || report.zeroHitTargets !== 0 || report.callRows !== 5 || !report.retentionLabel?.includes('1,000')) {
  throw new Error(`UI contract failed: ${JSON.stringify(report)}`)
}

const firstCall = 'document.querySelector(".us-calls-table tbody tr td")?.title'
const firstPage = await evaluate(firstCall)
const clickPage = async index => {
  const point = await evaluate(`(async () => {
    const button = document.querySelectorAll('.us-calls-page-buttons button')[${index}]
    if (button.disabled) throw new Error('Pagination button is disabled')
    button.scrollIntoView({ block: 'center', behavior: 'instant' })
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const rect = button.getBoundingClientRect()
    const x = rect.left + rect.width / 2
    const y = rect.top + rect.height / 2
    const hit = document.elementFromPoint(x, y)
    if (!button.contains(hit)) {
      const dialogs = [...document.querySelectorAll('[role="dialog"]:not(.us-shell), dialog')].map(dialog => dialog.innerText.slice(0, 600))
      throw new Error('Pagination obscured by ' + hit?.parentElement?.innerText.slice(0, 600) + ' · ' + JSON.stringify(dialogs))
    }
    return { x, y }
  })()`)
  await send('Input.dispatchMouseEvent', { ...point, type: 'mouseMoved' })
  await send('Input.dispatchMouseEvent', { ...point, type: 'mousePressed', button: 'left', clickCount: 1 })
  await send('Input.dispatchMouseEvent', { ...point, type: 'mouseReleased', button: 'left', clickCount: 1 })
}
await clickPage(1)
await waitForValue(() => evaluate(`document.querySelector('.us-calls-pager span').textContent.startsWith('6–')`), 'page two')
if (await evaluate(firstCall) === firstPage) throw new Error('Page two did not replace the first page rows')
await clickPage(0)
await waitForValue(() => evaluate(`${firstCall} === ${JSON.stringify(firstPage)}`), 'return to page one')
await send('Emulation.setDeviceMetricsOverride', { width: 420, height: 720, deviceScaleFactor: 1, mobile: false })
await clickPage(1)
await waitForValue(() => evaluate(`document.querySelector('.us-calls-pager span').textContent.startsWith('6–')`), 'page two on narrow screen')
await clickPage(0)
await waitForValue(() => evaluate(`document.querySelector('.us-calls-pager span').textContent.startsWith('1–')`), 'page one on narrow screen')
await send('Emulation.clearDeviceMetricsOverride')

const modelReport = await evaluate(`(() => {
  const toggle = document.querySelector('.us-model-toggle')
  const initial = document.querySelectorAll('.us-model-row:not(.us-model-other)').length
  toggle.click()
  return initial
})()`)
await waitForValue(() => evaluate(`document.querySelectorAll('.us-model-row').length === 8`), 'expanded model list')
await evaluate(`document.querySelector('.us-model-toggle').click()`)
const chartComplete = await evaluate(`Array.from(document.querySelectorAll('.us-bar-hit')).every(bar => Math.abs(Array.from(bar.children).reduce((total, segment) => total + parseFloat(segment.style.height), 0) - 100) < .01)`)
const chartMatchesDonut = await evaluate(`(() => {
  const legendColors = [...document.querySelectorAll('.us-legend .us-dot')].map(dot => getComputedStyle(dot).backgroundColor)
  const donutColors = [...document.querySelectorAll('.us-donut-segment')].map(segment => getComputedStyle(segment).stroke)
  return legendColors.length === 7 && new Set(legendColors).size === legendColors.length && legendColors.join() === donutColors.join()
})()`)
if (modelReport !== 6 || !chartComplete || !chartMatchesDonut) throw new Error('Model list, trend, or donut is incomplete')

const hoverPoint = async (selector, location) => {
  const point = await evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)})
    element.scrollIntoView({ block: 'center', behavior: 'instant' })
    const rect = element.getBoundingClientRect()
    return ${location}
  })()`)
  await send('Input.dispatchMouseEvent', { ...point, type: 'mouseMoved' })
}
const firstCard = 'document.querySelector(".us-card")'
const cardBackground = await evaluate(`getComputedStyle(${firstCard}).backgroundColor`)
await hoverPoint('.us-card', '{ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }')
await waitForValue(() => evaluate(`getComputedStyle(${firstCard}).backgroundColor !== ${JSON.stringify(cardBackground)}`), 'summary card hover')

await hoverPoint('.us-bar-column:has(.us-bar-hit)', '{ x: rect.left + rect.width / 2, y: rect.top + 12 }')
await waitForValue(() => evaluate(`Boolean(document.querySelector('.us-bar-column[data-highlighted] .us-bar-hit') && document.querySelector('.us-chart-tip'))`), 'trend column hover above the bar')
await waitForValue(() => evaluate(`(() => {
  const active = document.querySelector('.us-bar-column[data-highlighted]')
  const tip = getComputedStyle(document.querySelector('.us-chart-tip'))
  return getComputedStyle(active, '::before').content === 'none'
    && getComputedStyle(active.querySelector('.us-bar-segment')).filter !== 'none'
    && [...document.querySelectorAll('.us-bar-column:not([data-highlighted]) .us-bar-hit')].every(bar =>
      getComputedStyle(bar).opacity === '1' && [...bar.children].every(segment => {
        const style = getComputedStyle(segment)
        return style.filter === 'none' && style.opacity === '1'
      }))
    && tip.boxShadow === 'none' && tip.backdropFilter === 'none' && tip.backgroundColor.startsWith('rgb(')
})()`), 'bar hover highlights only the selected bar without a ghost overlay')

const checkTooltipBounds = label => waitForValue(() => evaluate(`(() => {
  const tip = document.querySelector('.us-chart-tip')
  if (!tip || getComputedStyle(tip).visibility !== 'visible') return false
  const box = tip.getBoundingClientRect()
  const panel = document.querySelector('.us-trend').getBoundingClientRect()
  const scroll = document.querySelector('.us-scroll').getBoundingClientRect()
  return box.left >= panel.left + 7 && box.right <= panel.right - 7
    && box.top >= scroll.top + 7 && box.bottom <= scroll.bottom - 7
    && [...tip.querySelectorAll('.us-chart-tip-row span, .us-chart-tip-row b')].every(cell => cell.scrollWidth <= cell.clientWidth + 1)
})()`), label)
const columnTop = '{ x: rect.left + rect.width / 2, y: rect.top + 12 }'
const lastActiveColumn = '.us-bar-column:nth-last-child(1 of :has(.us-bar-hit))'
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 720, deviceScaleFactor: 1, mobile: false })
await hoverPoint('.us-bar-column:has(.us-bar-hit)', columnTop)
await checkTooltipBounds('trend tooltip stays inside the left edge')
await hoverPoint(lastActiveColumn, columnTop)
await checkTooltipBounds('trend tooltip stays inside the right edge')
await send('Emulation.setDeviceMetricsOverride', { width: 280, height: 580, deviceScaleFactor: 1, mobile: false })
await hoverPoint(lastActiveColumn, columnTop)
await checkTooltipBounds('trend tooltip and token counts fit a narrow window')
await send('Emulation.clearDeviceMetricsOverride')

await hoverPoint('.us-donut-segment', `(() => {
  const point = element.getPointAtLength(element.getTotalLength() / 2).matrixTransform(element.getScreenCTM())
  return { x: point.x, y: point.y }
})()`)
await waitForValue(() => evaluate(`Boolean(document.querySelector('.us-donut-segment[data-highlighted]') && document.querySelector('.us-model-row[data-highlighted]') && document.querySelector('.us-donut-center span').textContent !== 'Tokens')`), 'donut segment hover and legend highlight')
await waitForValue(() => evaluate(`(() => {
  const active = document.querySelector('.us-donut-segment[data-highlighted]')
  return parseFloat(getComputedStyle(active).strokeWidth) > 9
    && [...document.querySelectorAll('.us-donut-segment:not([data-highlighted])')].every(segment => {
      const style = getComputedStyle(segment)
      return style.opacity === '1' && style.strokeOpacity === '1' && parseFloat(style.strokeWidth) === 9
    })
})()`), 'donut hover highlights only the selected segment')
await hoverPoint('.us-model-row:nth-child(2)', '{ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }')
await waitForValue(() => evaluate(`document.querySelector('.us-donut-segment:nth-child(2)').hasAttribute('data-highlighted')`), 'model legend hover selects its donut segment')
await send('Input.dispatchMouseEvent', { x: 5, y: 5, type: 'mouseMoved' })
await waitForValue(() => evaluate(`!document.querySelector('.us-donut-segment[data-highlighted]') && !document.querySelector('.us-bar-column[data-highlighted]')`), 'clear chart hover')

await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 730, deviceScaleFactor: 1, mobile: false })
const windowsLayout = await evaluate(`(() => {
  const root = document.documentElement
  root.setAttribute('data-windows-titlebar', '')
  root.style.setProperty('--dsh-windows-titlebar-height', '52px')
  const shell = document.querySelector('.us-shell')
  const scroll = document.querySelector('.us-scroll')
  scroll.scrollTop = 0
  const back = document.querySelector('.us-back')
  const captionBottom = shell.closest('[data-shell-overlay]').getBoundingClientRect().top + 52
  const box = back.getBoundingClientRect()
  const backVisible = back.contains(document.elementFromPoint(box.right - 4, box.top + box.height / 2)) && box.top >= captionBottom && box.right <= innerWidth
  const label = document.querySelector('.us-range-label').getBoundingClientRect()
  const rangeButtons = document.querySelector('.us-segment').getBoundingClientRect()
  const rangeSeparated = label.top >= captionBottom && (label.right <= rangeButtons.left || label.bottom <= rangeButtons.top) && rangeButtons.right <= innerWidth
  scroll.scrollTop = captionBottom + 36
  const scrollClip = scroll.getBoundingClientRect().top >= captionBottom
  root.removeAttribute('data-windows-titlebar')
  root.style.removeProperty('--dsh-windows-titlebar-height')
  return { backVisible, rangeSeparated, scrollClip }
})()`)
await send('Emulation.clearDeviceMetricsOverride')
if (!Object.values(windowsLayout).every(Boolean)) throw new Error(`Windows title bar overlaps the dashboard: ${JSON.stringify(windowsLayout)}`)

const themeReport = await evaluate(`(() => {
  const shell = document.querySelector('.us-shell')
  document.body.style.setProperty('--dsw-alias-bg-base', '#ffffff6b')
  document.body.removeAttribute('data-ds-dark-theme')
  const light = getComputedStyle(shell).backgroundColor
  document.body.setAttribute('data-ds-dark-theme', '')
  const dark = getComputedStyle(shell).backgroundColor
  const darkSurfaces = ['.us-card', '.us-chart-frame', '.us-select-trigger'].map(selector =>
    getComputedStyle(document.querySelector(selector)).backgroundColor)
  document.body.removeAttribute('data-ds-dark-theme')
  document.body.style.removeProperty('--dsw-alias-bg-base')
  return { light, dark, darkSurfaces }
})()`)
if (!themeReport.light.startsWith('rgb(') || !themeReport.dark.startsWith('rgb(') || themeReport.light === themeReport.dark) {
  throw new Error(`Dashboard surfaces must be opaque in both themes: ${JSON.stringify(themeReport)}`)
}
if (![themeReport.dark, ...themeReport.darkSurfaces].every(color => /^rgb\((\d+), \1, \1\)$/.test(color))) {
  throw new Error(`Dark dashboard surfaces must be neutral: ${JSON.stringify(themeReport)}`)
}
const followsHostFont = await evaluate(`(() => {
  document.body.style.setProperty('--dsh-font-family-text', 'monospace')
  const follows = ['.us-title', '.us-select-trigger', '.us-card-value', '.us-calls-table'].every(selector => getComputedStyle(document.querySelector(selector)).fontFamily.startsWith('monospace'))
  document.body.style.removeProperty('--dsh-font-family-text')
  return follows
})()`)
if (!followsHostFont) throw new Error('Dashboard typography does not follow the Harness font preference')

if (screenshotDir) {
  await mkdir(screenshotDir, { recursive: true })
  const capture = async (filename, captureBeyondViewport = true) => {
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport, fromSurface: true })
    const buffer = Buffer.from(result.data, 'base64')
    if (filename) await writeFile(resolve(screenshotDir, filename), buffer)
    return buffer
  }
  await evaluate(`document.body.removeAttribute('data-ds-dark-theme'); document.querySelector('.us-scroll').scrollTop = 0`)
  await new Promise(resolvePromise => setTimeout(resolvePromise, 900))
  const fullHeight = await evaluate(`document.querySelector('.us-scroll').scrollHeight`)
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: fullHeight, deviceScaleFactor: 1.5, mobile: false })
  await new Promise(resolvePromise => setTimeout(resolvePromise, 350))
  await capture('dashboard-light-full.png')
  await evaluate(`document.body.setAttribute('data-ds-dark-theme', '')`)
  await new Promise(resolvePromise => setTimeout(resolvePromise, 250))
  await capture('dashboard-dark-full.png')

  await send('Emulation.setDeviceMetricsOverride', { width: 960, height: 600, deviceScaleFactor: 1, mobile: false })
  await evaluate(`document.body.removeAttribute('data-ds-dark-theme'); document.querySelector('.us-scroll').scrollTop = 0`)
  await new Promise(resolvePromise => setTimeout(resolvePromise, 450))
  await evaluate(`(() => {
    const pointer = document.createElement('div')
    pointer.id = 'us-demo-pointer'
    pointer.innerHTML = '<svg viewBox="0 0 24 28" aria-hidden="true"><path d="M3 2.5v19l5.1-4.8 3.7 8.3 3.3-1.5-3.7-8.1 7-.2z" fill="white" stroke="#18202a" stroke-width="1.6" stroke-linejoin="round"/></svg>'
    pointer.style.cssText = 'position:fixed;left:0;top:0;width:22px;height:26px;z-index:9999;pointer-events:none;filter:drop-shadow(0 2px 2px rgba(0,0,0,.22));transform:translate(-40px,-40px)'
    document.body.append(pointer)
  })()`)
  const frames = []
  const delays = []
  const addFrame = async delay => { frames.push(await capture(undefined, false)); delays.push(delay) }
  let pointerX = 900
  let pointerY = 70
  const hidePointer = async () => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 })
    await evaluate(`document.querySelector('#us-demo-pointer').style.transform = 'translate(-40px,-40px)'`)
  }
  const hover = async selector => {
    const point = await evaluate(`(() => {
      const target = document.querySelector(${JSON.stringify(selector)})
      if (!target) return null
      const rect = target.getBoundingClientRect()
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }
    })()`)
    if (!point) throw new Error(`Unable to hover ${selector}`)
    const startX = pointerX
    const startY = pointerY
    for (let step = 1; step <= 4; step += 1) {
      pointerX = Math.round(startX + (point.x - startX) * step / 4)
      pointerY = Math.round(startY + (point.y - startY) * step / 4)
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pointerX, y: pointerY })
      await evaluate(`document.querySelector('#us-demo-pointer').style.transform = 'translate(${pointerX}px,${pointerY}px)'`)
      await new Promise(resolvePromise => setTimeout(resolvePromise, 65))
      await addFrame(80)
    }
    await new Promise(resolvePromise => setTimeout(resolvePromise, 160))
  }
  const scrollTo = async (target, steps) => {
    await hidePointer()
    const start = await evaluate(`document.querySelector('.us-scroll').scrollTop`)
    for (let step = 1; step <= steps; step += 1) {
      const eased = 1 - Math.pow(1 - step / steps, 3)
      const next = Math.round(start + (target - start) * eased)
      await evaluate(`document.querySelector('.us-scroll').scrollTop = ${next}`)
      await new Promise(resolvePromise => setTimeout(resolvePromise, 70))
      await addFrame(90)
    }
  }
  await addFrame(900)
  await hover('.us-card')
  await addFrame(700)
  const heatTop = await evaluate(`Math.max(0, document.querySelector('.us-heat-panel').offsetTop - 18)`)
  await scrollTo(heatTop, 3)
  await hover('.us-cell-tip[data-level="5"]')
  await addFrame(950)
  const trendTop = await evaluate(`Math.max(0, document.querySelector('.us-trend').offsetTop - 18)`)
  await scrollTo(trendTop, 6)
  await hover('.us-bar-hit')
  await addFrame(1050)
  const modelTop = await evaluate(`Math.max(0, document.querySelector('.us-model-layout').closest('.us-panel').offsetTop - 18)`)
  await scrollTo(modelTop, 5)
  await hover('.us-model-row:nth-child(2)')
  await addFrame(850)
  const callsTop = await evaluate(`Math.max(0, document.querySelector('.us-calls-table').closest('.us-panel').offsetTop - 18)`)
  await scrollTo(callsTop, 9)
  await hover('.us-calls-table tbody tr')
  await addFrame(850)
  await scrollTo(0, 8)
  await addFrame(1100)
  await sharp(frames, { join: { animated: true } }).gif({ loop: 0, delay: delays, colours: 128, dither: 0.7, effort: 8 }).toFile(resolve(screenshotDir, 'usage-demo.gif'))
}

console.log(JSON.stringify(report, null, 2))
socket.close()
