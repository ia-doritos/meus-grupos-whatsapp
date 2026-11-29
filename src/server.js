// Tela local (http://localhost:3000) para conectar o WhatsApp, extrair e baixar as planilhas.
// Roda só no seu computador (127.0.0.1), não precisa de login e não envia mensagens.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { connect, closeQuietly, hasSession, sleep, AUTH_DIR, OUTPUT_DIR } from './connection.js'
import { createContactsStore } from './contacts-store.js'
import { runExtraction, writeOutputs, writeSelection, readLastResult, normalizeNumber } from './extract.js'
import { buildPlan, buildIndividualPlan, createGroup, sendIndividual, readLastCreation, listAdminTargets } from './group.js'
import { listTemplates, saveTemplate, deleteTemplate } from './templates.js'

const require = createRequire(import.meta.url)
const QRCode = require('qrcode-terminal/vendor/QRCode')
const QRErrorCorrectLevel = require('qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel')

const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public')
const DOWNLOADS = ['planilha_unificada.xlsx', 'contatos_unicos.csv', 'resumo_grupos.csv', 'sem_numero.csv', 'log_criacao.csv', 'diagnostico.log']
// Planilhas geradas por seleção de grupos: planilha_<rótulo>_<data>.xlsx, sempre direto em output/.
const isSelectionFile = (f) => /^planilha_[A-Za-z0-9_-]+\.xlsx$/.test(f)

// ---------- estado ----------
let contacts = createContactsStore()
let sock = null
const state = {
  phase: 'idle', // idle | connecting | waiting_scan | syncing | ready | extracting | creating | error
  qrSvg: null,
  pairingCode: null,
  me: null,
  progress: null,
  error: null
}
const setError = (msg) => { state.phase = 'error'; state.error = msg; state.qrSvg = null; state.pairingCode = null }

function qrToSvg(text) {
  const qr = new QRCode(-1, QRErrorCorrectLevel.L)
  qr.addData(text); qr.make()
  const n = qr.getModuleCount(), m = 4
  let d = ''
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + m} ${r + m}h1v1h-1z`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 2 * m} ${n + 2 * m}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/></svg>`
}

const connectOpts = () => ({ onSocket: (s) => contacts.bind(s) })

async function startConnect(phone) {
  if (['connecting', 'waiting_scan', 'syncing', 'ready', 'extracting', 'creating'].includes(state.phase)) return
  const isNew = !hasSession()
  Object.assign(state, { phase: 'connecting', error: null, qrSvg: null, pairingCode: null })
  try {
    sock = await connect({
      ...connectOpts(),
      allowQr: true,
      phone: phone || undefined,
      onQr: (qr) => { state.phase = 'waiting_scan'; state.qrSvg = qrToSvg(qr) },
      onPairingCode: (code) => { state.phase = 'waiting_scan'; state.pairingCode = code }
    })
    state.qrSvg = null; state.pairingCode = null
    state.me = { number: normalizeNumber(sock.user?.id), name: sock.user?.name || '' }
    state.phase = 'syncing'
    // Os nomes da agenda só chegam logo após parear: na primeira vez, espera a sincronização.
    const t0 = Date.now()
    const [min, idle, max] = isNew ? [20000, 15000, 120000] : [4000, 3000, 15000]
    while (Date.now() - t0 < max) {
      await sleep(1000)
      if (Date.now() - t0 >= min && contacts.idleMs >= idle) break
    }
    contacts.save()
    state.phase = 'ready'
  } catch (err) {
    contacts.save()
    setError(err.message)
  }
}

// ---------- criação de grupo (única escrita no WhatsApp) ----------
const previews = new Map() // previewId -> { plan, at }
const PREVIEW_TTL_MS = 15 * 60 * 1000

function makePreview({ kind = 'group', name, numbers, message = '', existingId = null }) {
  const last = readLastResult()
  const names = Object.fromEntries((last?.unicos || []).map((r) => [r[0], r[1]]))
  const me = state.me?.number || last?.me || ''
  if (!['group', 'community', 'individual'].includes(kind)) throw new Error('Tipo inválido.')
  const plan = kind === 'individual'
    ? buildIndividualPlan({ numbers, me, names, message })
    : buildPlan({ name, numbers, me, names })
  const previewId = randomUUID()
  previews.set(previewId, { plan, kind, message, existingId: kind === 'individual' ? null : existingId, at: Date.now() })
  return {
    previewId, kind, name: plan.name, total: plan.valid.length, batches: plan.batches.length,
    batchSize: plan.batchSize, estimatedMinutes: plan.estimatedMinutes, invalid: plan.invalid, warning: plan.warning,
    hasMessage: !!String(message).trim(), sample: plan.sample || null, existing: !!existingId
  }
}

async function startCreate(previewId) {
  const p = previews.get(previewId)
  previews.delete(previewId) // cada conferência vale para uma execução só
  state.phase = 'creating'
  state.progress = { step: 'Começando...', current: 0, total: p.plan.valid.length }
  const onProgress = (x) => { state.progress = x }
  try {
    if (p.kind === 'individual') await sendIndividual({ sock, plan: p.plan, message: p.message, onProgress })
    else await createGroup({ sock, plan: p.plan, kind: p.kind, message: p.message, existingId: p.existingId, onProgress })
    state.phase = 'ready'
    state.progress = null
  } catch (err) {
    state.progress = null
    setError('A operação falhou: ' + err.message)
  }
}

async function startExtract() {
  if (state.phase !== 'ready' || !sock) return
  state.phase = 'extracting'
  state.progress = { step: 'Começando...', current: 0, total: 0 }
  try {
    const r = await runExtraction({ sock, contacts, connectOpts: connectOpts(), onProgress: (p) => { state.progress = p } })
    sock = r.sock
    state.progress = { step: 'Gravando as planilhas...', current: 0, total: 0 }
    writeOutputs(r.result)
    contacts.save()
    state.phase = 'ready'
    state.progress = null
  } catch (err) {
    state.progress = null
    setError('A extração falhou: ' + err.message)
  }
}

async function disconnect(forget) {
  if (sock) {
    if (forget) { try { await sock.logout() } catch {} }
    await closeQuietly(sock)
    sock = null
  }
  if (forget) {
    fs.rmSync(AUTH_DIR, { recursive: true, force: true })
    fs.mkdirSync(AUTH_DIR, { recursive: true })
    contacts = createContactsStore()
  }
  Object.assign(state, { phase: 'idle', me: null, qrSvg: null, pairingCode: null, error: null, progress: null })
}

function openPath(p) {
  const cmd = process.platform === 'win32' ? ['explorer', [p]] : process.platform === 'darwin' ? ['open', [p]] : ['xdg-open', [p]]
  try { spawn(cmd[0], cmd[1], { detached: true, stdio: 'ignore' }).unref() } catch {}
}

// ---------- HTTP ----------
const PORT = Number(process.env.PORT) || 3000
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)) }

function readBody(req) {
  return new Promise((resolve) => {
    let b = ''
    req.on('data', (c) => { b += c; if (b.length > 1e5) req.destroy() })
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')) } catch { resolve({}) } })
  })
}

const server = http.createServer(async (req, res) => {
  // Só aceita acesso pelo próprio computador (protege contra sites tentando acessar a tela).
  const host = (req.headers.host || '').split(':')[0]
  if (!['localhost', '127.0.0.1'].includes(host)) return json(res, 403, { error: 'forbidden' })
  const url = new URL(req.url, `http://${req.headers.host}`)

  if (req.method === 'POST' && !(req.headers['content-type'] || '').includes('application/json')) {
    return json(res, 415, { error: 'json only' })
  }

  try {
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      return res.end(fs.readFileSync(path.join(PUBLIC_DIR, 'index.html')))
    }
    if (req.method === 'GET' && url.pathname === '/api/state') {
      return json(res, 200, { ...state, hasSession: hasSession(), contactsCached: contacts.size, outputDir: OUTPUT_DIR })
    }
    if (req.method === 'GET' && url.pathname === '/api/result') {
      return json(res, 200, readLastResult())
    }
    if (req.method === 'GET' && url.pathname === '/api/download') {
      const f = url.searchParams.get('f')
      if (!f || !(DOWNLOADS.includes(f) || isSelectionFile(f))) return json(res, 404, { error: 'not found' })
      const p = path.join(OUTPUT_DIR, f)
      if (!fs.existsSync(p)) return json(res, 404, { error: 'not found' })
      const type = f.endsWith('.log') ? 'text/plain; charset=utf-8' : f.endsWith('.xlsx') ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv; charset=utf-8'
      res.writeHead(200, { 'Content-Type': type, 'Content-Disposition': `attachment; filename="${f}"` })
      return fs.createReadStream(p).pipe(res)
    }
    if (req.method === 'POST' && url.pathname === '/api/connect') {
      const { phone } = await readBody(req)
      startConnect(phone)
      return json(res, 200, { ok: true })
    }
    if (req.method === 'POST' && url.pathname === '/api/extract') {
      startExtract()
      return json(res, 200, { ok: true })
    }
    if (req.method === 'POST' && url.pathname === '/api/selection') {
      // Gera a planilha só com os grupos marcados, a partir da última leitura (não consulta o WhatsApp).
      const { groupIds } = await readBody(req)
      const last = readLastResult()
      if (!last) return json(res, 400, { error: 'Leia os grupos primeiro.' })
      if (!Array.isArray(groupIds) || !groupIds.length) return json(res, 400, { error: 'Marque pelo menos um grupo.' })
      return json(res, 200, { file: writeSelection(last, groupIds) })
    }
    if (req.method === 'POST' && url.pathname === '/api/group/preview') {
      // Modo simulação: só mostra o que seria feito. Não acessa o WhatsApp.
      try { return json(res, 200, makePreview(await readBody(req))) } catch (err) { return json(res, 400, { error: err.message }) }
    }
    if (req.method === 'POST' && url.pathname === '/api/group/create') {
      const { previewId, confirm } = await readBody(req)
      if (confirm !== true) return json(res, 400, { error: 'Confirmação ausente.' })
      const p = previews.get(previewId)
      if (!p || Date.now() - p.at > PREVIEW_TTL_MS) return json(res, 400, { error: 'A conferência expirou. Clique em "Conferir antes de criar" de novo.' })
      if (state.phase !== 'ready' || !sock) return json(res, 400, { error: 'Conecte seu WhatsApp antes de criar o grupo.' })
      startCreate(previewId)
      return json(res, 200, { ok: true })
    }
    if (req.method === 'GET' && url.pathname === '/api/targets') {
      if (state.phase !== 'ready' || !sock) return json(res, 400, { error: 'Conecte seu WhatsApp primeiro.' })
      try { return json(res, 200, await listAdminTargets(sock)) } catch (err) { return json(res, 500, { error: err.message }) }
    }
    if (req.method === 'GET' && url.pathname === '/api/templates') {
      return json(res, 200, listTemplates())
    }
    if (req.method === 'POST' && url.pathname === '/api/templates') {
      try { return json(res, 200, saveTemplate(await readBody(req))) } catch (err) { return json(res, 400, { error: err.message }) }
    }
    if (req.method === 'POST' && url.pathname === '/api/templates/delete') {
      const { id } = await readBody(req)
      deleteTemplate(id)
      return json(res, 200, { ok: true })
    }
    if (req.method === 'GET' && url.pathname === '/api/group/last') {
      return json(res, 200, readLastCreation())
    }
    if (req.method === 'POST' && url.pathname === '/api/disconnect') {
      if (state.phase === 'creating') return json(res, 409, { error: 'Aguarde a criação do grupo terminar.' })
      const { forget } = await readBody(req)
      await disconnect(!!forget)
      return json(res, 200, { ok: true })
    }
    if (req.method === 'POST' && url.pathname === '/api/reset-error') {
      if (state.phase === 'error') Object.assign(state, { phase: 'idle', error: null })
      return json(res, 200, { ok: true })
    }
    if (req.method === 'POST' && url.pathname === '/api/open-folder') {
      fs.mkdirSync(OUTPUT_DIR, { recursive: true })
      openPath(OUTPUT_DIR)
      return json(res, 200, { ok: true })
    }
    json(res, 404, { error: 'not found' })
  } catch (err) {
    json(res, 500, { error: err.message })
  }
})

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    // Provavelmente o programa já está aberto (clique duplo no atalho): só abre a tela de novo.
    console.log(`O programa já está aberto. Abrindo a tela em http://localhost:${PORT} ...`)
    if (!process.env.NO_BROWSER) openBrowser(`http://localhost:${PORT}`)
    return setTimeout(() => process.exit(0), 3000)
  }
  console.error(err)
  process.exit(1)
})

function openBrowser(url) {
  if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref()
  else openPath(url)
}

server.listen(PORT, '127.0.0.1', () => {
  const url = `http://localhost:${PORT}`
  console.log(`\nTela aberta em: ${url}`)
  console.log('Deixe esta janela aberta enquanto usa. Para sair, feche esta janela ou aperte Ctrl+C.\n')
  if (!process.env.NO_BROWSER) openBrowser(url)
  if (hasSession()) startConnect() // já pareado: conecta sozinho
})

const shutdown = async () => { if (sock) await closeQuietly(sock); process.exit(0) }
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
