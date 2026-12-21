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
  const entry = resolve('history-fixture.js')
  const fixture = `
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import Block from './src/components/chat/HistoryBlock.jsx'
    const root = { current: document.querySelector('main') }
    const render = createRoot(root.current)
    const blocks = Array.from({ length: 100 }, (_, i) => React.createElement(Block,
      { key: i, root, initial: i < 2, virtual: true, pinned: false, count: 16 },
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
    const count = await Promise.race([complete, closed.then(() => 0)])
    assert.ok(count > 0 && count < 10, 'expected only nearby blocks, got ' + count)
    console.log('Chrome mounted ' + count + ' of 100 blocks after scrolling back')
  } finally {
    clearTimeout(deadline)
    child.kill()
    server.close()
    server.closeAllConnections()
    await closed.catch(() => {})
  }
})
