import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'vite'

// Run against the Chrome installed on GitHub's Ubuntu runner, or set CHROME_BIN locally.
const chrome = process.env.CHROME_BIN || (process.env.GITHUB_ACTIONS && process.platform === 'linux' && 'google-chrome')
test('Chrome releases remote history blocks and remounts them when scrolling', { skip: !chrome, timeout: 45000 }, async t => {
  const fixture = `
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import Block from './src/components/chat/HistoryBlock.jsx'
    import { buildTimeline } from './src/lib/timeline.js'
    const root = { current: document.querySelector('main') }
    const render = createRoot(root.current)
    const sparse = Array.from({ length: 1600 }, (_, i) => ({ id: 1 + i * 50, created_at: 'today' }))
    const groups = buildTimeline(sparse, String, String)[0].blocks
    if (groups.length !== 100) throw Error('Unexpected group count')
    const blocks = groups.map((group, i) => React.createElement(Block,
      { key: group.key, root, initial: i < 2, virtual: true, pinned: false, count: group.items.length },
      () => React.createElement('article', { id: 'b' + i, style: { height: 1000 + i + 'px' } }, i)))
    render.render(blocks)
    let phase = 0
    const timer = setInterval(() => {
      const el = root.current
      const has = id => document.getElementById('b' + id)
      if (!phase && has(0) && has(1)) {
        el.scrollTop = el.scrollHeight
        phase++
      } else if (phase === 1 && has(99) && !has(0)) {
        el.scrollTop = 0
        phase++
      } else if (phase === 2 && has(0) && !has(99)) {
        clearInterval(timer)
        fetch('/done?mounted=' + el.querySelectorAll('article').length)
      }
    }, 50)
  `
  const count = await runFixture(t, fixture)
  assert.ok(count > 0 && count < 10, 'expected only nearby blocks, got ' + count)
  console.log('Chrome mounted ' + count + ' of 100 blocks after scrolling back')
})

test('chat surfaces adapt to phone and desktop widths, density, theme and reduced motion', { skip: !chrome, timeout: 45000 }, async t => {
  const result = await runFixture(t, `
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { flushSync } from 'react-dom'
    import Skeleton from './src/components/chat/ChatSkeleton.jsx'
    import { studioOwner, updateStudio, studioSnapshot } from './src/lib/studio.js'
    import css from './src/chat-surfaces.css?inline'
    studioOwner('test-a')
    updateStudio({ compactChats: true })
    studioOwner('test-b')
    let passed = Number(studioSnapshot().compactChats === false)
    studioOwner('test-a')
    passed += Number(studioSnapshot().compactChats === true)
    for (const width of [320, 390, 1280]) {
      const frame = document.createElement('iframe')
      frame.width = width
      frame.height = 800
      document.body.append(frame)
      const doc = frame.contentDocument
      doc.head.innerHTML = '<style>*{box-sizing:border-box}body{margin:0}html{--panel:white;--muted:#444;--accent:#b5121e}.dark{--panel:#11121c;--muted:#bbb}'+css+'</style>'
      doc.body.innerHTML = '<div class="cw-inbox"><div id="list"></div></div><div class="cw-write"><textarea></textarea></div>'
      doc.documentElement.dataset.cwMotion = 'off'
      flushSync(() => createRoot(doc.querySelector('#list')).render(React.createElement(Skeleton, {list:true})))
      const status = doc.querySelector('[role=status]')
      const style = node => frame.contentWindow.getComputedStyle(node)
      const normal = status.offsetHeight
      const light = style(status.querySelector('i')).backgroundColor
      doc.documentElement.className = 'dark'
      doc.querySelector('.cw-inbox').dataset.compact = 'true'
      passed += Number(status.offsetHeight < normal && status.offsetHeight > 0)
      passed += Number(light !== style(status.querySelector('i')).backgroundColor)
      passed += Number(style(status).animationName === 'none' && doc.body.scrollWidth <= width)
      passed += Number((style(doc.querySelector('textarea')).fontSize === '16px') === (width < 768))
    }
    fetch('/done?mounted=' + passed)
  `)
  assert.equal(result, 14)
})

async function runFixture(t, fixture) {
  const entry = resolve('history-fixture.js')
  const result = await build({
    configFile: false, logLevel: 'error',
    plugins: [{ name: 'fixture', resolveId: id => id === entry ? entry : null, load: id => id === entry ? fixture : null }],
    build: { write: false, rollupOptions: { input: entry } },
  })
  const code = result.output.find(chunk => chunk.isEntry).code
  const dir = await mkdtemp(join(tmpdir(), 'chat-history-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  let finish
  const complete = new Promise(resolve => { finish = resolve })
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
    if (url.pathname === '/done') finish(Number(url.searchParams.get('mounted')))
    if (url.pathname === '/app.js') {
      res.setHeader('Content-Type', 'text/javascript')
      res.end(code)
    } else {
      res.setHeader('Content-Type', 'text/html')
      res.end('<main style="height:600px;overflow:auto;overflow-anchor:none"></main><script type="module" src="/app.js"></script>')
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const child = spawn(chrome, ['--headless', '--disable-gpu', '--no-first-run', '--user-data-dir=' + dir,
    'http://127.0.0.1:' + server.address().port], { stdio: 'ignore' })
  const closed = once(child, 'close')
  const deadline = setTimeout(() => finish(0), 20000)
  try {
    return await Promise.race([complete, closed.then(() => 0)])
  } finally {
    clearTimeout(deadline)
    child.kill()
    server.close()
    server.closeAllConnections()
    await closed.catch(() => {})
  }
}
