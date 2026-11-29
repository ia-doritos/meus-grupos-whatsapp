// Núcleo da extração SOMENTE LEITURA (usado pelo terminal e pela tela).
// Não envia mensagens e não altera nenhum grupo.
import fs from 'node:fs'
import path from 'node:path'
import { jidDecode } from '@whiskeysockets/baileys'
import { withReconnect, sleep, OUTPUT_DIR } from './connection.js'
import { writeCsv, safeFileName } from './csv.js'
import { writeXlsx } from './xlsx.js'

const PAUSE_MS = () => 1500 + Math.floor(Math.random() * 1500) // pausa entre consultas por grupo

const isLid = (jid) => typeof jid === 'string' && jid.endsWith('@lid')
const isPn = (jid) => typeof jid === 'string' && jid.endsWith('@s.whatsapp.net')
const lidUser = (jid) => jidDecode(jid)?.user ?? String(jid).split('@')[0].split(':')[0]

/** Jid PN -> só dígitos com DDI (ex.: 5511999999999). Retorna '' se não for um número válido. */
export function normalizeNumber(pnJid) {
  if (!pnJid) return ''
  const user = jidDecode(pnJid)?.user ?? String(pnJid).split('@')[0].split(':')[0]
  const digits = String(user).replace(/\D/g, '')
  return digits.length >= 8 && digits.length <= 15 ? digits : ''
}

function groupType(g) {
  if (g.isCommunity) return 'comunidade'
  if (g.isCommunityAnnounce) return 'avisos da comunidade'
  return 'grupo'
}

/**
 * Lê todos os grupos e monta as tabelas.
 * @returns {Promise<{sock, result}>} sock pode ser um novo, se houve reconexão
 */
export async function runExtraction({ sock, contacts, connectOpts = {}, onProgress = () => {} }) {
  const myNumber = normalizeNumber(sock.user?.id)
  const myLid = sock.user?.lid ? lidUser(sock.user.lid) : ''

  onProgress({ step: 'Preparando...', current: 0, total: 0 })
  await sleep(5000) // deixa chegar atualizações pendentes de contatos/LIDs

  // 1) Lista todos os grupos (uma consulta só, com retry).
  onProgress({ step: 'Buscando a lista de grupos...', current: 0, total: 0 })
  let r = await withReconnect(sock, (s) => s.groupFetchAllParticipating(), { label: 'listar grupos', connectOpts })
  sock = r.sock
  const groups = Object.values(r.result).sort((a, b) => (a.subject || '').localeCompare(b.subject || '', 'pt-BR'))

  // 2) Grupos que vieram sem participantes: consulta um por um, com pausa.
  for (const [i, g] of groups.entries()) {
    if (g.participants?.length) continue
    onProgress({ step: `Lendo o grupo "${g.subject}"...`, current: i + 1, total: groups.length })
    await sleep(PAUSE_MS())
    r = await withReconnect(sock, (s) => s.groupMetadata(g.id), { label: `detalhar "${g.subject}"`, connectOpts })
    sock = r.sock
    g.participants = r.result.participants || []
  }

  // 3) Mapa LID -> número a partir do que os próprios grupos informam.
  const lidToPn = new Map()
  for (const g of groups) {
    for (const p of g.participants) {
      if (isLid(p.id) && isPn(p.phoneNumber)) lidToPn.set(lidUser(p.id), p.phoneNumber)
      if (isPn(p.id) && isLid(p.lid)) lidToPn.set(lidUser(p.lid), p.id)
    }
  }

  async function resolvePn(p) {
    if (isPn(p.id)) return p.id
    if (isPn(p.phoneNumber)) return p.phoneNumber
    if (isLid(p.id)) {
      const u = lidUser(p.id)
      if (lidToPn.has(u)) return lidToPn.get(u)
      const cached = contacts.pnForLid(p.id)
      if (cached) return cached
      try { // tabela LID->número guardada pelo Baileys em auth/ (local, sem rede)
        const pn = await sock.signalRepository?.lidMapping?.getPNForLID(p.id)
        if (pn) return pn
      } catch {}
    }
    return null
  }

  // Grupos diferentes com o mesmo nome ganham o final do id.
  const subjectCount = new Map()
  for (const g of groups) subjectCount.set(g.subject || '(sem nome)', (subjectCount.get(g.subject || '(sem nome)') || 0) + 1)
  const displayName = (g) => {
    const s = g.subject || '(sem nome)'
    return subjectCount.get(s) > 1 ? `${s} [${g.id.split('@')[0].slice(-6)}]` : s
  }

  // 4) Monta as linhas.
  const porGrupo = [] // { id, name, type, rows: [[grupo, numero, nome, admin]] }
  const unicos = new Map() // numero -> { nome, grupos:Set }
  const semNumero = []
  let selfSkipped = false

  for (const [i, g] of groups.entries()) {
    onProgress({ step: 'Organizando os participantes...', current: i + 1, total: groups.length })
    const subject = displayName(g)
    const rows = []
    for (const p of g.participants) {
      const pnJid = await resolvePn(p)
      const lidJid = isLid(p.id) ? p.id : p.lid
      let numero = pnJid ? normalizeNumber(pnJid) : ''
      const isMe = (numero && numero === myNumber) || (lidJid && myLid && lidUser(lidJid) === myLid)
      if (isMe && !numero) numero = myNumber
      const nome = contacts.nameFor(pnJid, lidJid, p.id)
      const admin = p.admin === 'admin' || p.admin === 'superadmin' ? 'sim' : 'não'

      if (!numero) {
        if (!isMe) semNumero.push([lidJid ? lidUser(lidJid) : p.id, subject, nome, admin])
        rows.push([subject, '', nome, admin])
        continue
      }
      rows.push([subject, numero, nome, admin])
      if (isMe) { selfSkipped = true; continue }
      const u = unicos.get(numero) || { nome: '', grupos: new Set() }
      if (!u.nome && nome) u.nome = nome
      u.grupos.add(subject)
      unicos.set(numero, u)
    }
    porGrupo.push({ id: g.id, name: subject, type: groupType(g), rows })
  }

  const unicosRows = [...unicos.entries()]
    .sort((a, b) => b[1].grupos.size - a[1].grupos.size || a[0].localeCompare(b[0]))
    .map(([numero, u]) => [numero, u.nome, u.grupos.size, [...u.grupos].join(' ; ')])

  return {
    sock,
    result: {
      me: myNumber,
      extractedAt: new Date().toISOString(),
      porGrupo,
      resumo: porGrupo.map((g) => [g.name, g.id, g.rows.length, g.type]),
      unicos: unicosRows,
      semNumero,
      selfSkipped
    }
  }
}

const H = {
  grupo: ['grupo', 'numero', 'nome', 'admin'],
  resumo: ['grupo', 'id', 'total_participantes', 'tipo'],
  unicos: ['numero', 'nome', 'quantidade_de_grupos', 'lista_de_grupos'],
  sem: ['lid', 'grupo', 'nome', 'admin']
}

function xlsxSheets(result) {
  const totalRow = ['Total', '', result.resumo.reduce((n, r) => n + r[2], 0), '']
  return [
    { name: 'Únicos', header: H.unicos, rows: result.unicos, widths: [16, 34, 20, 90], textCols: [0] },
    { name: 'Por grupo', header: H.grupo, rows: result.porGrupo.flatMap((g) => g.rows), widths: [44, 16, 34, 8], textCols: [1] },
    { name: 'Resumo', header: H.resumo, rows: [...result.resumo, totalRow], widths: [44, 30, 20, 22] },
    { name: 'Sem número', header: H.sem, rows: result.semNumero, widths: [22, 44, 34, 8], textCols: [0] }
  ]
}

/** Grava CSVs (UTF-8 com BOM, vírgula) e a planilha unificada .xlsx (todos os grupos) em output/. */
export function writeOutputs(result) {
  fs.rmSync(path.join(OUTPUT_DIR, 'grupos'), { recursive: true, force: true }) // remove CSVs antigos
  const used = new Set()
  for (const g of result.porGrupo) {
    let base = safeFileName(g.name, g.id.split('@')[0])
    if (used.has(base.toLowerCase())) base = `${base}_${g.id.split('@')[0]}`
    used.add(base.toLowerCase())
    writeCsv(path.join(OUTPUT_DIR, 'grupos', `${base}.csv`), H.grupo, g.rows)
  }
  writeCsv(path.join(OUTPUT_DIR, 'resumo_grupos.csv'), H.resumo, result.resumo)
  writeCsv(path.join(OUTPUT_DIR, 'contatos_unicos.csv'), H.unicos, result.unicos)
  writeCsv(path.join(OUTPUT_DIR, 'sem_numero.csv'), H.sem, result.semNumero)
  writeXlsx(path.join(OUTPUT_DIR, 'planilha_unificada.xlsx'), xlsxSheets(result))
  fs.writeFileSync(path.join(OUTPUT_DIR, 'ultima_extracao.json'), JSON.stringify(result))
}

/**
 * Recorta uma extração para os grupos escolhidos (sem consultar o WhatsApp).
 * "Únicos" e a quantidade de grupos de cada pessoa passam a contar só esses grupos.
 */
export function buildSelection(result, groupIds) {
  const ids = new Set(groupIds)
  const porGrupo = result.porGrupo.filter((g) => ids.has(g.id))
  const names = new Set(porGrupo.map((g) => g.name))
  const unicos = new Map()
  for (const g of porGrupo) {
    for (const [, numero, nome] of g.rows) {
      if (!numero || numero === result.me) continue
      const u = unicos.get(numero) || { nome: '', grupos: [] }
      if (!u.nome && nome) u.nome = nome
      if (!u.grupos.includes(g.name)) u.grupos.push(g.name)
      unicos.set(numero, u)
    }
  }
  return {
    ...result,
    porGrupo,
    resumo: result.resumo.filter((r) => ids.has(r[1])),
    unicos: [...unicos.entries()]
      .sort((a, b) => b[1].grupos.length - a[1].grupos.length || a[0].localeCompare(b[0]))
      .map(([numero, u]) => [numero, u.nome, u.grupos.length, u.grupos.join(' ; ')]),
    semNumero: result.semNumero.filter((r) => names.has(r[1]))
  }
}

/** Gera a planilha .xlsx só com os grupos escolhidos. Retorna o nome do arquivo criado em output/. */
export function writeSelection(result, groupIds) {
  const sel = buildSelection(result, groupIds)
  if (!sel.porGrupo.length) throw new Error('Nenhum grupo escolhido.')
  const date = new Date().toISOString().slice(0, 10)
  const label = sel.porGrupo.length === 1
    ? (sel.porGrupo[0].name.normalize('NFD').replace(/[^A-Za-z0-9 _-]/g, '').trim().replace(/\s+/g, '_').slice(0, 50) || 'grupo')
    : sel.porGrupo.length === result.porGrupo.length ? 'todos_os_grupos' : `${sel.porGrupo.length}_grupos`
  const file = `planilha_${label}_${date}.xlsx`
  writeXlsx(path.join(OUTPUT_DIR, file), xlsxSheets(sel))
  return file
}

/** Lê a última extração salva (para a tela mostrar sem reconectar). */
export function readLastResult() {
  try { return JSON.parse(fs.readFileSync(path.join(OUTPUT_DIR, 'ultima_extracao.json'), 'utf8')) } catch { return null }
}
