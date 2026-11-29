// Exportação SOMENTE LEITURA pelo terminal (a mesma lógica da tela: npm start).
// Não envia mensagens e não altera nenhum grupo.
//
// Gera em output/:
//   grupos/<nome-do-grupo>.csv  -> grupo, numero, nome, admin
//   resumo_grupos.csv           -> grupo, id, total_participantes, tipo
//   contatos_unicos.csv         -> numero, nome, quantidade_de_grupos, lista_de_grupos (separados por " ; ")
//   sem_numero.csv              -> lid, grupo, nome, admin (participantes sem número resolvível)
//   planilha_unificada.xlsx     -> abas Únicos, Por grupo, Resumo, Sem número
import { connect, closeQuietly } from './connection.js'
import { createContactsStore } from './contacts-store.js'
import { runExtraction, writeOutputs } from './extract.js'

async function main() {
  const contacts = createContactsStore()
  const connectOpts = { onSocket: (s) => contacts.bind(s) }
  const sock0 = await connect(connectOpts)
  console.log('Conectado. Lendo grupos...')
  let last = ''
  const { sock, result } = await runExtraction({
    sock: sock0, contacts, connectOpts,
    onProgress: ({ step }) => { if (step !== last) console.log(step); last = step }
  })
  writeOutputs(result)
  contacts.save()
  await closeQuietly(sock)

  const total = result.resumo.reduce((n, x) => n + x[2], 0)
  const lids = new Set(result.semNumero.map((x) => x[0])).size
  console.log('\n=== Concluído (nada foi enviado ou alterado) ===')
  console.log(`Grupos exportados:            ${result.resumo.length}  -> output/grupos/`)
  console.log(`Participações (soma):         ${total}`)
  console.log(`Contatos únicos com número:   ${result.unicos.length} (com nome: ${result.unicos.filter((x) => x[1]).length})  -> output/contatos_unicos.csv`)
  console.log(`Sem número (LID não resolvido): ${lids} pessoa(s) em ${result.semNumero.length} linha(s)  -> output/sem_numero.csv`)
  console.log('Planilha unificada:           output/planilha_unificada.xlsx')
  console.log(`Seu número ${result.selfSkipped ? 'foi encontrado e ' : ''}ficou fora da lista única.`)
}

main().then(() => process.exit(0)).catch((err) => {
  console.error('\nErro:', err.message)
  process.exit(1)
})
