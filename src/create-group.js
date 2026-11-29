// Cria um grupo NOVO pelo terminal, a partir de um CSV com a coluna "numero".
// Padrão: modo simulação (--dry-run), que só mostra o que seria feito.
// Para criar de verdade: --confirmar
//
// Uso:
//   npm run create-group -- --nome "Família Silva"                       (simula com output/contatos_unicos.csv)
//   npm run create-group -- --nome "Família Silva" --arquivo output/aprovados.csv
//   npm run create-group -- --nome "Família Silva" --confirmar           (cria de verdade)
import fs from 'node:fs'
import path from 'node:path'
import { connect, closeQuietly, OUTPUT_DIR } from './connection.js'
import { buildPlan, createGroup } from './group.js'
import { normalizeNumber } from './extract.js'

function arg(name) {
  const i = process.argv.indexOf(name)
  return i > -1 ? process.argv[i + 1] : undefined
}

/** CSV simples com aspas (o formato gerado por este projeto, Excel ou Google Planilhas). */
function parseCsv(text) {
  const rows = []; let row = []; let cur = ''; let q = false
  text = text.replace(/^﻿/, '')
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++ } else if (c === '"') q = false; else cur += c }
    else if (c === '"') q = true
    else if (c === ',' || c === ';') { row.push(cur); cur = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = '' }
    else cur += c
  }
  if (cur || row.length) { row.push(cur); rows.push(row) }
  return rows.filter((r) => r.some((x) => x.trim()))
}

async function main() {
  const nome = arg('--nome')
  const arquivo = arg('--arquivo') || path.join(OUTPUT_DIR, 'contatos_unicos.csv')
  const confirmar = process.argv.includes('--confirmar')
  if (!nome) throw new Error('Informe o nome do grupo: --nome "Nome do grupo"')
  if (!fs.existsSync(arquivo)) throw new Error(`Arquivo não encontrado: ${arquivo}`)

  const [header, ...rows] = parseCsv(fs.readFileSync(arquivo, 'utf8'))
  const iNum = header.findIndex((h) => h.trim().toLowerCase() === 'numero')
  const iNome = header.findIndex((h) => h.trim().toLowerCase() === 'nome')
  if (iNum < 0) throw new Error('O arquivo precisa ter uma coluna chamada "numero".')
  const numbers = rows.map((r) => (r[iNum] || '').replace(/^'/, ''))
  const names = Object.fromEntries(rows.map((r) => [normalizeNumber(String(r[iNum] || '').replace(/\D/g, '') + '@s.whatsapp.net'), iNome > -1 ? r[iNome] : '']))

  const plan = buildPlan({ name: nome, numbers, names })
  console.log(`\nGrupo: "${plan.name}"`)
  console.log(`Pessoas: ${plan.valid.length} (arquivo: ${arquivo})`)
  console.log(`Lotes: ${plan.batches.length} de até ${plan.batchSize} pessoas, com 20 a 60 s entre lotes (≈ ${plan.estimatedMinutes} min)`)
  plan.batches.forEach((b, i) => console.log(`  Lote ${i + 1}: ${b.map((p) => p.number).join(', ')}`))
  if (plan.invalid.length) { console.log('Ficarão de fora:'); plan.invalid.forEach((x) => console.log(`  ${x.number}: ${x.reason}`)) }
  if (plan.warning) console.log(`ATENÇÃO: ${plan.warning}`)

  if (!confirmar) {
    console.log('\nMODO SIMULAÇÃO: nada foi criado. Para criar de verdade, repita o comando com --confirmar')
    return
  }

  console.log('\nCriando de verdade...')
  const sock = await connect()
  // O seu próprio número não pode ser adicionado (você já entra como administrador).
  const me = normalizeNumber(sock.user?.id)
  const finalPlan = buildPlan({ name: nome, numbers, names, me })
  let last = ''
  const r = await createGroup({ sock, plan: finalPlan, onProgress: ({ step }) => { if (step !== last) console.log(step); last = step } })
  await closeQuietly(sock)

  console.log(`\n=== ${r.groupId ? 'Grupo criado' : 'Grupo NÃO criado'} ===`)
  console.log(`Entraram: ${r.added.length}   Não entraram: ${r.failed.length}`)
  if (r.stoppedEarly) console.log(`Parado por segurança: ${r.stopReason}`)
  if (r.inviteLink) console.log(`Link de convite: ${r.inviteLink}`)
  if (r.failed.length) {
    console.log('\nMande o link de convite para:')
    r.failed.forEach((f) => console.log(`  ${f.number} ${f.name || ''} — ${f.reason}`))
  }
  console.log('\nRegistro completo: output/log_criacao.csv')
}

main().then(() => process.exit(0)).catch((err) => {
  console.error('\nErro:', err.message)
  process.exit(1)
})
