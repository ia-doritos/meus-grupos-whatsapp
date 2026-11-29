// Criação de um grupo NOVO com uma lista aprovada de números.
// Esta é a ÚNICA escrita no WhatsApp que o programa faz. Não envia mensagens
// e não altera grupos existentes.
//
// Funcionamento:
//  1. buildPlan(): valida e divide em lotes (modo simulação; não acessa o WhatsApp).
//  2. createGroup(): cria o grupo com o 1º lote e adiciona os demais em lotes de 10,
//     com pausa aleatória de 20 a 60 s. Para sozinho em sinais de bloqueio ou erros seguidos.
//     Ao final, busca o link de convite.
import fs from 'node:fs'
import path from 'node:path'
import { normalizeNumber } from './extract.js'
import { sleep, OUTPUT_DIR } from './connection.js'
import { writeCsv } from './csv.js'

export const BATCH_SIZE = 10
export const DELAY_MIN_MS = 20_000
export const DELAY_MAX_MS = 60_000
export const WARN_ABOVE = 100
const MAX_CONSECUTIVE_BAD_BATCHES = 3

/** Motivos conhecidos (códigos devolvidos pelo WhatsApp por participante). */
const REASONS = {
  403: 'A pessoa só aceita entrar em grupos por convite (privacidade).',
  408: 'A pessoa saiu de um grupo seu há pouco tempo; mande o convite.',
  401: 'Não foi possível adicionar (a pessoa pode ter bloqueado você).',
  404: 'Número não encontrado no WhatsApp.',
  500: 'Erro do WhatsApp ao adicionar.'
}
export const reasonFor = (code) => REASONS[code] || `Não foi possível adicionar (código ${code}).`

/** Valida nome e números e divide em lotes. Não acessa o WhatsApp. */
export function buildPlan({ name, numbers, me = '', names = {} }) {
  const groupName = String(name || '').trim()
  if (!groupName) throw new Error('Digite o nome do grupo.')
  if (Array.from(groupName).length > 100) throw new Error('O nome do grupo pode ter no máximo 100 caracteres.')

  const valid = []
  const invalid = []
  const seen = new Set()
  for (const raw of numbers || []) {
    const n = normalizeNumber(String(raw).replace(/\D/g, '') + '@s.whatsapp.net')
    if (!n) { invalid.push({ number: String(raw), reason: 'Número inválido.' }); continue }
    if (n === me) { invalid.push({ number: n, reason: 'É o seu próprio número (você já entra como administrador).' }); continue }
    if (seen.has(n)) continue
    seen.add(n)
    valid.push({ number: n, name: names[n] || '' })
  }
  if (!valid.length) throw new Error('Nenhum número válido para adicionar.')

  const batches = []
  for (let i = 0; i < valid.length; i += BATCH_SIZE) batches.push(valid.slice(i, i + BATCH_SIZE))
  const avgDelay = (DELAY_MIN_MS + DELAY_MAX_MS) / 2
  const estimatedSeconds = Math.round(((batches.length - 1) * avgDelay) / 1000 + batches.length * 3)
  return {
    name: groupName,
    valid,
    invalid,
    batches,
    batchSize: BATCH_SIZE,
    estimatedMinutes: Math.max(1, Math.ceil(estimatedSeconds / 60)),
    warning: valid.length > WARN_ABOVE
      ? `Grupos grandes aumentam o risco de o WhatsApp limitar seu número. Recomendamos até ${WARN_ABOVE} pessoas.`
      : null
  }
}

const digitsOf = (jid) => normalizeNumber(jid)
/** Variante do celular brasileiro com/sem o 9 (contas antigas podem estar sem o 9 no WhatsApp). */
function brVariant(n) {
  const m = n.match(/^55(\d{2})(\d{8,9})$/)
  if (!m) return null
  return m[2].length === 9 && m[2][0] === '9' ? `55${m[1]}${m[2].slice(1)}` : m[2].length === 8 ? `55${m[1]}9${m[2]}` : null
}

/** Descobre o jid oficial de cada número (1 consulta por lote). */
async function resolveJids(sock, batch) {
  const out = new Map() // number -> jid | null
  let list
  try { list = await sock.onWhatsApp(...batch.map((p) => p.number)) } catch { list = undefined }
  if (!Array.isArray(list)) { // consulta falhou: segue com o número como está
    for (const p of batch) out.set(p.number, `${p.number}@s.whatsapp.net`)
    return out
  }
  const found = new Map(list.filter((r) => r.exists).map((r) => [digitsOf(r.jid), r.jid]))
  for (const p of batch) {
    const v = brVariant(p.number)
    out.set(p.number, found.get(p.number) || (v && found.get(v)) || null)
  }
  return out
}

const isBlockSignal = (err) => {
  const code = err?.output?.statusCode ?? err?.data?.statusCode
  return [401, 403, 429].includes(code) || /rate|overlimit|forbidden|logged/i.test(err?.message || '')
}

/** Troca as variáveis do modelo: {nome}, {nome_do_grupo}, {data}. */
export function renderMessage(text, { nome = '', grupo = '' } = {}) {
  const first = String(nome || '').trim().split(/[\s,;.\-|/()]+/)[0] || ''
  return String(text || '')
    .replace(/ ?\{nome\}/g, (m) => (first ? m.replace('{nome}', first) : ''))
    .replace(/\{nome_do_grupo\}/g, grupo)
    .replace(/\{data\}/g, new Date().toLocaleDateString('pt-BR'))
}

/**
 * Cria um GRUPO ou uma COMUNIDADE com as pessoas do plano e, se pedido, posta uma mensagem.
 * - grupo: todos os membros se veem.
 * - comunidade: as pessoas entram no grupo de avisos (o WhatsApp esconde os números dos membros
 *   e só administradores postam). A mensagem vai para o grupo de avisos.
 * @returns {Promise<object>} { kind, groupId, name, inviteLink, added, failed, message, stoppedEarly, stopReason, finishedAt }
 */
export async function createGroup({ sock, plan, kind = 'group', message = '', existingId = null, onProgress = () => {}, delayMin = DELAY_MIN_MS, delayMax = DELAY_MAX_MS }) {
  const isCommunity = kind === 'community'
  plan = withoutMe(plan, sock)
  const label = isCommunity ? 'a comunidade' : 'o grupo'
  const added = []
  const failed = []
  let groupId = existingId || null // grupo ou comunidade (pai); se já existe, só adicionamos pessoas
  let postTo = null    // onde a mensagem é postada (grupo, ou grupo de avisos da comunidade)
  if (existingId) {
    onProgress({ step: 'Preparando...', current: 0, total: plan.valid.length })
    postTo = isCommunity ? await findAnnounceGroup(sock, existingId) : existingId
    diag(`grupo de avisos: ${postTo || 'NÃO encontrado'}`)
    if (isCommunity && !postTo) stopReason = 'Não encontramos o grupo de avisos desta comunidade. Abra a comunidade no celular e confira se ela tem o grupo "Avisos".'
  }
  let stopReason = null
  let badStreak = 0
  let communityWay = null
  diag(`--- ${kind}${existingId ? ' existente' : ' nova'} "${plan.name}" (${plan.valid.length} pessoas) id=${existingId || '-'}`)
  const total = plan.valid.length
  const progress = (step, batchIdx) => onProgress({ step, current: added.length + failed.length, total, batch: batchIdx + 1, batches: plan.batches.length })
  const record = (p, ok, code, reason) => (ok ? added : failed).push({ number: p.number, name: p.name, ...(ok ? {} : { code: String(code), reason }) })

  for (const [bi, batch] of plan.batches.entries()) {
    if (stopReason) break
    if (bi > 0) {
      const wait = delayMin + Math.floor(Math.random() * Math.max(1, delayMax - delayMin))
      progress(`Esperando ${Math.round(wait / 1000)} segundos antes do próximo lote (proteção contra bloqueio)...`, bi)
      await sleep(wait)
    }
    if (sock.isClosed) { stopReason = 'A conexão com o WhatsApp caiu.'; break }
    progress(bi === 0 && !existingId ? `Criando ${label}...` : `Adicionando o lote ${bi + 1} de ${plan.batches.length}...`, bi)

    try {
      const jids = await resolveJids(sock, batch)
      batch.filter((p) => !jids.get(p.number)).forEach((p) => record(p, false, 404, reasonFor(404)))
      const toAdd = batch.filter((p) => jids.get(p.number))
      for (const p of toAdd) p._jid = jids.get(p.number) // número no formato oficial do WhatsApp

      if (!groupId && isCommunity) {
        const since = Math.floor(Date.now() / 1000) - 30
        let meta = null
        try { meta = await sock.communityCreate(plan.name, '') } catch (err) { if (isBlockSignal(err)) throw err }
        // A biblioteca às vezes cria a comunidade mas não consegue ler a resposta logo em seguida:
        // nesse caso procuramos a comunidade recém-criada pelo nome e horário.
        groupId = meta?.id || await findCreatedCommunity(sock, plan.name, since)
        if (!groupId) throw new Error('O WhatsApp não confirmou a criação da comunidade. Confira no celular se ela aparece e, se sim, apague-a antes de tentar de novo.')
        await sleep(2500)
        // Quem entrar pelo link não precisa esperar aprovação.
        try { await sock.communityJoinApprovalMode(groupId, 'off') } catch {}
        postTo = await findAnnounceGroup(sock, groupId)
      }

      if (!toAdd.length) { badStreak++ } else if (!groupId) {
        // Grupo: o 1º lote entra na criação. A resposta não traz o motivo de quem ficou de fora,
        // então conferimos quem entrou e tentamos de novo os que faltam (para saber o motivo).
        const meta = await sock.groupCreate(plan.name, toAdd.map(jids_))
        groupId = meta.id
        postTo = groupId
        await sleep(2000)
        const members = new Set()
        try {
          const m = await sock.groupMetadata(groupId)
          for (const x of m.participants || []) [x.id, x.phoneNumber].forEach((j) => { const d = digitsOf(j); if (d) members.add(d) })
        } catch {}
        const notIn = toAdd.filter((p) => !members.has(digitsOf(jids_(p))))
        toAdd.filter((p) => !notIn.includes(p)).forEach((p) => record(p, true))
        if (notIn.length) await addAndRecord(notIn)
        badStreak = 0
      } else {
        const okCount = await addAndRecord(toAdd)
        badStreak = okCount ? 0 : badStreak + 1
      }
    } catch (err) {
      badStreak++
      batch.filter((p) => !added.some((a) => a.number === p.number) && !failed.some((f) => f.number === p.number))
        .forEach((p) => record(p, false, err?.output?.statusCode || 'erro', /bad-request/i.test(err.message) ? 'O WhatsApp recusou o pedido (bad-request). Confira se você é administrador.' : `Erro ao adicionar: ${err.message}`))
      if (!groupId) { stopReason = `Não foi possível criar ${label}: ${err.message}`; break }
      if (isBlockSignal(err)) { stopReason = 'O WhatsApp recusou a ação. Pode ser um sinal de limite ou bloqueio.'; break }
    }
    if (badStreak >= MAX_CONSECUTIVE_BAD_BATCHES) { stopReason = `${MAX_CONSECUTIVE_BAD_BATCHES} lotes seguidos sem conseguir adicionar ninguém.`; break }
  }

  const done = new Set([...added, ...failed].map((p) => p.number))
  plan.valid.filter((p) => !done.has(p.number)).forEach((p) => record(p, false, 'parado', 'Não processado: a criação foi interrompida por segurança.'))

  let inviteLink = null
  if (groupId) {
    try {
      const code = isCommunity ? await sock.communityInviteCode(groupId) : await sock.groupInviteCode(groupId)
      if (code) inviteLink = `https://chat.whatsapp.com/${code}`
    } catch {}
  }

  // Mensagem: só se a criação terminou sem parada de segurança e alguém entrou.
  const msg = { requested: !!String(message).trim(), sent: false, error: null, text: '' }
  if (msg.requested) {
    if (!groupId) msg.error = `${label} não foi criad${isCommunity ? 'a' : 'o'}.`
    else if (stopReason) msg.error = 'Não enviada: a criação parou por segurança.'
    else if (!added.length) msg.error = 'Não enviada: ninguém entrou.'
    else if (!postTo) msg.error = 'Não encontramos o grupo de avisos da comunidade. Poste a mensagem pelo celular.'
    else {
      progress('Enviando a mensagem...', plan.batches.length - 1)
      await sleep(3000 + Math.floor(Math.random() * 3000))
      msg.text = renderMessage(message, { grupo: plan.name })
      try { await sock.sendMessage(postTo, { text: msg.text }); msg.sent = true } catch (err) { msg.error = `Falha ao enviar: ${err.message}` }
    }
  }

  const result = {
    kind, existing: !!existingId, groupId, name: plan.name, inviteLink, added, failed, message: msg,
    stoppedEarly: !!stopReason, stopReason, finishedAt: new Date().toISOString()
  }
  writeLog(result)
  return result

  // Comunidade: o WhatsApp aceita só um dos caminhos. Testamos na ordem e guardamos o que funcionou.
  async function addToCommunity(jidList) {
    const ways = [
      ['avisos', () => postTo && sock.groupParticipantsUpdate(postTo, jidList, 'add')],
      ['comunidade', () => sock.communityParticipantsUpdate(groupId, jidList, 'add')],
      ['comunidade-como-grupo', () => sock.groupParticipantsUpdate(groupId, jidList, 'add')]
    ]
    const order = communityWay ? ways.filter((w) => w[0] === communityWay) : ways
    let lastErr
    for (const [name, fn] of order) {
      try {
        const r = await fn()
        if (!r) continue
        diag(`adicionar via ${name}: ok (${r.map((x) => x.status).join(',')})`)
        communityWay = name
        return r
      } catch (err) {
        lastErr = err
        diag(`adicionar via ${name}: ERRO ${err.message} ${JSON.stringify(err?.data || err?.output?.payload || '').slice(0, 300)}`)
        if (isBlockSignal(err) && !/bad-request/i.test(err.message)) throw err
      }
    }
    throw lastErr || new Error('Nenhum caminho de adição funcionou.')
  }

  async function addAndRecord(people) {
    let res
    if (!isCommunity) res = await sock.groupParticipantsUpdate(groupId, people.map(jids_), 'add')
    else res = await addToCommunity(people.map(jids_))
    let ok = 0
    const list = res || []
    const byDigits = new Map(list.map((r) => [digitsOf(r.jid), String(r.status)]))
    // O WhatsApp pode responder com o identificador interno (LID) em vez do número:
    // se nada casar pelo número e a resposta tiver uma linha por pessoa, usamos a ordem.
    const anyMatch = people.some((p) => byDigits.has(digitsOf(jids_(p))) || byDigits.has(p.number))
    const byOrder = !anyMatch && list.length === people.length
    if (!anyMatch) diag(`resposta sem número de telefone (${list.length} linhas para ${people.length} pessoas); usando ${byOrder ? 'a ordem' : 'nada'}`)
    for (const [i, p] of people.entries()) {
      const st = byOrder ? String(list[i].status) : (byDigits.get(digitsOf(jids_(p))) ?? byDigits.get(p.number))
      if (st === '200' || st === '409') { record(p, true); ok++ } // 409 = já está
      else record(p, false, st ?? 'sem resposta', st ? reasonFor(Number(st)) : 'O WhatsApp não respondeu sobre esta pessoa.')
    }
    return ok
  }
}
/** Diagnóstico técnico (sem números de telefone) em output/diagnostico.log. */
function diag(line) {
  try {
    const safe = String(line).replace(/\d{8,}(?=@s\.whatsapp\.net|@lid)/g, '***')
    fs.mkdirSync(OUTPUT_DIR, { recursive: true })
    fs.appendFileSync(path.join(OUTPUT_DIR, 'diagnostico.log'), `${new Date().toISOString()} ${safe}\n`)
  } catch {}
}

/** Garante que o número da conta conectada não seja incluído. */
function withoutMe(plan, sock) {
  const me = normalizeNumber(sock.user?.id)
  if (!me || !plan.valid.some((p) => p.number === me)) return plan
  const valid = plan.valid.filter((p) => p.number !== me)
  const batches = []
  for (let i = 0; i < valid.length; i += BATCH_SIZE) batches.push(valid.slice(i, i + BATCH_SIZE))
  return { ...plan, valid, batches }
}
function jids_(p) { return p._jid || `${p.number}@s.whatsapp.net` }

/** Comunidades e grupos em que você é administrador (para adicionar pessoas a um que já existe). */
export async function listAdminTargets(sock) {
  const all = Object.values(await sock.groupFetchAllParticipating())
  const me = normalizeNumber(sock.user?.id)
  const myLid = String(sock.user?.lid || '').split('@')[0].split(':')[0]
  const isMe = (p) => [p.id, p.phoneNumber, p.lid].some((j) => j && (normalizeNumber(j) === me || (myLid && String(j).split('@')[0].split(':')[0] === myLid)))
  const out = []
  for (const g of all) {
    if (g.isCommunityAnnounce) continue
    const mine = (g.participants || []).find(isMe)
    const admin = mine && (mine.admin === 'admin' || mine.admin === 'superadmin')
    if (!admin && !(g.isCommunity && (g.owner && normalizeNumber(g.owner) === me))) continue
    out.push({ id: g.id, name: g.subject || '(sem nome)', kind: g.isCommunity ? 'community' : 'group', size: g.size || (g.participants || []).length })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
}

/** Procura uma comunidade criada agora há pouco com este nome (até ~15 s de tentativas). */
async function findCreatedCommunity(sock, name, sinceSec) {
  for (let i = 0; i < 5; i++) {
    await sleep(3000)
    try {
      const all = Object.values(await sock.groupFetchAllParticipating())
      const c = all.filter((g) => g.isCommunity && g.subject === name && (!g.creation || g.creation >= sinceSec))
        .sort((a, b) => (b.creation || 0) - (a.creation || 0))[0]
      if (c) return c.id
      // a comunidade pode não aparecer na lista, mas o grupo de avisos dela sim
      const av = all.find((g) => g.isCommunityAnnounce && g.linkedParent && (!g.creation || g.creation >= sinceSec) && (g.subject === name || !g.subject))
      if (av) return av.linkedParent
    } catch {}
  }
  return null
}

/** Procura o grupo de avisos de uma comunidade recém-criada. */
async function findAnnounceGroup(sock, communityId) {
  for (let i = 0; i < 3; i++) {
    try {
      const all = await sock.groupFetchAllParticipating()
      const g = Object.values(all).find((x) => x.linkedParent === communityId && x.isCommunityAnnounce)
      if (g) return g.id
    } catch {}
    try {
      const linked = await sock.communityFetchLinkedGroups(communityId)
      for (const lg of linked?.linkedGroups || []) {
        if (!lg.id) continue
        try { const m = await sock.groupMetadata(lg.id); if (m.isCommunityAnnounce) return lg.id } catch {}
      }
    } catch {}
    await sleep(2500)
  }
  return null
}

// ---------- envio individual (cada pessoa no privado) ----------
export const INDIVIDUAL_MAX = 50
export const IND_DELAY_MIN_MS = 25_000
export const IND_DELAY_MAX_MS = 60_000

/** Valida o envio individual. Não acessa o WhatsApp. */
export function buildIndividualPlan({ numbers, me = '', names = {}, message }) {
  if (!String(message || '').trim()) throw new Error('Escolha ou escreva a mensagem.')
  const plan = buildPlan({ name: 'envio individual', numbers, me, names })
  if (plan.valid.length > INDIVIDUAL_MAX) throw new Error(`Por segurança, o envio individual é limitado a ${INDIVIDUAL_MAX} pessoas por vez. Você escolheu ${plan.valid.length}.`)
  const avg = (IND_DELAY_MIN_MS + IND_DELAY_MAX_MS) / 2
  return {
    ...plan,
    estimatedMinutes: Math.max(1, Math.ceil(((plan.valid.length - 1) * avg) / 60000)),
    sample: renderMessage(message, { nome: plan.valid[0].name }),
    warning: plan.valid.length > 20 ? 'Mandar a mesma mensagem para muitas pessoas no privado é o que mais leva o WhatsApp a bloquear números. Prefira a comunidade para grupos grandes.' : null
  }
}

/** Envia a mensagem para cada pessoa, uma por vez, com pausas. Para em sinais de bloqueio. */
export async function sendIndividual({ sock, plan, message, onProgress = () => {}, delayMin = IND_DELAY_MIN_MS, delayMax = IND_DELAY_MAX_MS }) {
  plan = withoutMe(plan, sock)
  const added = [] // enviados
  const failed = []
  let stopReason = null
  let badStreak = 0
  const total = plan.valid.length
  const record = (p, ok, code, reason) => (ok ? added : failed).push({ number: p.number, name: p.name, ...(ok ? {} : { code: String(code), reason }) })

  for (const [i, p] of plan.valid.entries()) {
    if (i > 0) {
      const wait = delayMin + Math.floor(Math.random() * Math.max(1, delayMax - delayMin))
      onProgress({ step: `Esperando ${Math.round(wait / 1000)} segundos antes da próxima mensagem (proteção contra bloqueio)...`, current: i, total })
      await sleep(wait)
    }
    if (sock.isClosed) { stopReason = 'A conexão com o WhatsApp caiu.'; break }
    onProgress({ step: `Enviando para ${p.name || 'pessoa'} (${i + 1} de ${total})...`, current: i, total })
    try {
      const jids = await resolveJids(sock, [p])
      const jid = jids.get(p.number)
      if (!jid) { record(p, false, 404, reasonFor(404)); badStreak++ } else {
        await sock.sendMessage(jid, { text: renderMessage(message, { nome: p.name }) })
        record(p, true); badStreak = 0
      }
    } catch (err) {
      record(p, false, err?.output?.statusCode || 'erro', `Falha ao enviar: ${err.message}`)
      badStreak++
      if (isBlockSignal(err)) { stopReason = 'O WhatsApp recusou o envio. Pode ser um sinal de limite ou bloqueio.'; break }
    }
    if (badStreak >= 3) { stopReason = '3 envios seguidos falharam.'; break }
  }
  const done = new Set([...added, ...failed].map((p) => p.number))
  plan.valid.filter((p) => !done.has(p.number)).forEach((p) => record(p, false, 'parado', 'Não enviado: o envio foi interrompido por segurança.'))

  const result = {
    kind: 'individual', groupId: null, name: 'Envio individual', inviteLink: null, added, failed,
    message: { requested: true, sent: added.length > 0, error: null, text: message },
    stoppedEarly: !!stopReason, stopReason, finishedAt: new Date().toISOString()
  }
  writeLog(result)
  return result
}

const TIPO = { group: 'grupo', community: 'comunidade', individual: 'individual' }

/** Registra em output/log_criacao.csv (acumulativo) e guarda o último resultado. */
function writeLog(result) {
  const file = path.join(OUTPUT_DIR, 'log_criacao.csv')
  let prev = []
  try {
    prev = fs.readFileSync(file, 'utf8').replace(/^﻿/, '').trim().split(/\r?\n/).slice(1)
  } catch {}
  const when = new Date(result.finishedAt).toLocaleString('pt-BR')
  const rows = [
    ...result.added.map((p) => [when, TIPO[result.kind] || result.kind, result.name, p.number, p.name, result.kind === 'individual' ? 'enviado' : 'adicionado', '', '']),
    ...result.failed.map((p) => [when, TIPO[result.kind] || result.kind, result.name, p.number, p.name, 'falhou', p.reason, p.code])
  ]
  writeCsv(file, ['data_hora', 'tipo', 'grupo', 'numero', 'nome', 'resultado', 'motivo', 'codigo'], rows)
  if (prev.length) { // acrescenta o histórico anterior depois das linhas novas
    fs.appendFileSync(file, prev.join('\r\n') + '\r\n', 'utf8')
  }
  fs.writeFileSync(path.join(OUTPUT_DIR, 'ultima_criacao.json'), JSON.stringify(result))
}

export function readLastCreation() {
  try { return JSON.parse(fs.readFileSync(path.join(OUTPUT_DIR, 'ultima_criacao.json'), 'utf8')) } catch { return null }
}
