// Exportação SOMENTE LEITURA dos participantes dos seus grupos.
// Não envia mensagens e não altera nenhum grupo.
//
// Gera em output/:
//   grupos/<nome-do-grupo>.csv  -> grupo, numero, nome, admin
//   resumo_grupos.csv           -> grupo, id, total_participantes, tipo
//   contatos_unicos.csv         -> numero, nome, quantidade_de_grupos, lista_de_grupos (separados por " ; ")
//   sem_numero.csv              -> lid, grupo, nome, admin (participantes sem número resolvível)
import fs from 'node:fs'
import path from 'node:path'
import { jidDecode } from '@whiskeysockets/baileys'
import { connect, closeQuietly, withReconnect, sleep, OUTPUT_DIR } from './connection.js'
import { createContactsStore } from './contacts-store.js'
import { writeCsv, safeFileName } from './csv.js'

const PAUSE_MS = () => 1500 + Math.floor(Math.random() * 1500) // pausa entre consultas por grupo

const isLid = (jid) => typeof jid === 'string' && jid.endsWith('@lid')
const isPn = (jid) => typeof jid === 'string' && jid.endsWith('@s.whatsapp.net')

/** Jid PN -> só dígitos com DDI (ex.: 5511999999999). Retorna '' se não for um número válido. */
function normalizeNumber(pnJid) {
  const user = jidDecode(pnJid)?.user ?? String(pnJid).split('@')[0].split(':')[0]
  const digits = String(user).replace(/\D/g, '')
  return digits.length >= 8 && digits.length <= 15 ? digits : ''
}

const lidUser = (jid) => jidDecode(jid)?.user ?? String(jid).split('@')[0].split(':')[0]

function groupType(g) {
  if (g.isCommunity) return 'comunidade'
  if (g.isCommunityAnnounce) return 'avisos da comunidade'
  return 'grupo'
}

async function main() {
  const contacts = createContactsStore()
  const connectOpts = { onSocket: (s) => contacts.bind(s) }
  let sock = await connect(connectOpts)

  const myNumber = normalizeNumber(sock.user?.id)
  const myLid = sock.user?.lid ? lidUser(sock.user.lid) : ''
  console.log(`Conectado como ${myNumber}. Buscando grupos...`)

  // Dá alguns segundos para chegarem atualizações pendentes de contatos/LIDs.
  await sleep(5000)

  // 1) Lista todos os grupos (uma consulta só, com retry).
  let r = await withReconnect(sock, (s) => s.groupFetchAllParticipating(), { label: 'listar grupos', connectOpts })
  sock = r.sock
  const groups = Object.values(r.result).sort((a, b) => (a.subject || '').localeCompare(b.subject || '', 'pt-BR'))
  console.log(`Grupos encontrados: ${groups.length}`)

  // 2) Se algum grupo veio sem participantes, consulta individualmente, em sequência e com pausa.
  for (const g of groups) {
    if (g.participants?.length) continue
    await sleep(PAUSE_MS())
    r = await withReconnect(sock, (s) => s.groupMetadata(g.id), { label: `detalhar "${g.subject}"`, connectOpts })
    sock = r.sock
    g.participants = r.result.participants || []
  }

  // 3) Mapa LID -> número a partir de tudo que os próprios grupos informaram.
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
      // Tabela LID->número que o próprio Baileys guarda em auth/ (consulta local, sem rede).
      try {
        const pn = await sock.signalRepository?.lidMapping?.getPNForLID(p.id)
        if (pn) return pn
      } catch {}
    }
    return null
  }

  // 4) Monta as linhas.
  fs.rmSync(path.join(OUTPUT_DIR, 'grupos'), { recursive: true, force: true }) // remove CSVs antigos
  const usedNames = new Set()
  const resumo = []
  const unicos = new Map() // numero -> { nome, grupos:Set }
  const semNumero = []
  let selfSkipped = false

  // Grupos diferentes com o mesmo nome ganham o final do id, para não se confundirem.
  const subjectCount = new Map()
  for (const g of groups) subjectCount.set(g.subject || '(sem nome)', (subjectCount.get(g.subject || '(sem nome)') || 0) + 1)
  const displayName = (g) => {
    const s = g.subject || '(sem nome)'
    return subjectCount.get(s) > 1 ? `${s} [${g.id.split('@')[0].slice(-6)}]` : s
  }

  for (const g of groups) {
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
      u.grupos.add(subject) // subject já é único por grupo (displayName)
      unicos.set(numero, u)
    }

    // Nome de arquivo único (grupos com o mesmo nome recebem o final do id).
    let base = safeFileName(subject, g.id.split('@')[0])
    if (usedNames.has(base.toLowerCase())) base = `${base}_${g.id.split('@')[0]}`
    usedNames.add(base.toLowerCase())
    writeCsv(path.join(OUTPUT_DIR, 'grupos', `${base}.csv`), ['grupo', 'numero', 'nome', 'admin'], rows)
    resumo.push([subject, g.id, g.participants.length, groupType(g)])
  }

  writeCsv(path.join(OUTPUT_DIR, 'resumo_grupos.csv'), ['grupo', 'id', 'total_participantes', 'tipo'], resumo)

  const unicosRows = [...unicos.entries()]
    .sort((a, b) => b[1].grupos.size - a[1].grupos.size || a[0].localeCompare(b[0]))
    .map(([numero, u]) => [numero, u.nome, u.grupos.size, [...u.grupos].join(' ; ')])
  writeCsv(path.join(OUTPUT_DIR, 'contatos_unicos.csv'),
    ['numero', 'nome', 'quantidade_de_grupos', 'lista_de_grupos'], unicosRows)

  writeCsv(path.join(OUTPUT_DIR, 'sem_numero.csv'), ['lid', 'grupo', 'nome', 'admin'], semNumero)

  contacts.save()
  await closeQuietly(sock)

  // 5) Resumo no terminal.
  const totalLinhas = resumo.reduce((n, x) => n + x[2], 0)
  const lidsUnicos = new Set(semNumero.map((x) => x[0])).size
  const comNome = unicosRows.filter((x) => x[1]).length
  console.log('\n=== Concluído (nada foi enviado ou alterado) ===')
  console.log(`Grupos exportados:            ${groups.length}  -> output/grupos/`)
  console.log(`Participações (soma):         ${totalLinhas}`)
  console.log(`Contatos únicos com número:   ${unicosRows.length} (com nome: ${comNome})  -> output/contatos_unicos.csv`)
  console.log(`Sem número (LID não resolvido): ${lidsUnicos} pessoa(s) em ${semNumero.length} linha(s)  -> output/sem_numero.csv`)
  console.log(`Seu número ${selfSkipped ? 'foi encontrado e ' : ''}ficou fora da lista única.`)
  if (contacts.size === 0) {
    console.log('\nAviso: nenhum nome em cache. Os nomes da agenda só chegam na sincronização logo após o QR;')
    console.log('se quiser nomes, desconecte este aparelho no celular, apague auth/ e rode npm run login de novo.')
  }
}

main().then(() => process.exit(0)).catch((err) => {
  console.error('\nErro:', err.message)
  process.exit(1)
})
