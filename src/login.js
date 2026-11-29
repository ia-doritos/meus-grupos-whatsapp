// Login: mostra o QR code no terminal na primeira vez e salva a sessão em auth/.
// Nas próximas execuções reconecta sem QR, usando a sessão salva.
// Depois de conectar, espera a sincronização inicial dos contatos para guardar
// os nomes (agenda/perfil) em auth/contacts.json. Não lê nem envia mensagens.
import { connect, closeQuietly, sleep } from './connection.js'
import { createContactsStore } from './contacts-store.js'

const MIN_WAIT = 20_000   // espera mínima pela sincronização
const IDLE_WAIT = 15_000  // encerra após 15s sem novos contatos
const MAX_WAIT = 120_000  // limite máximo

const contacts = createContactsStore()

try {
  const sock = await connect({ allowQr: true, onSocket: (s) => contacts.bind(s) })
  const me = sock.user
  console.log(`\nConectado como: ${me?.name ?? '(sem nome)'} — ${me?.id?.split(':')[0].split('@')[0]}`)
  console.log('Aguardando a sincronização dos contatos (até 2 min)...')

  const t0 = Date.now()
  while (Date.now() - t0 < MAX_WAIT) {
    await sleep(2000)
    if (Date.now() - t0 >= MIN_WAIT && contacts.idleMs >= IDLE_WAIT) break
  }
  contacts.save()
  console.log(`Contatos com nome/ID em cache: ${contacts.size} (novos/atualizados nesta execução: ${contacts.changes})`)
  console.log('Sessão salva em auth/. Os próximos scripts vão usar esta sessão sem QR.')
  await closeQuietly(sock)
  process.exit(0)
} catch (err) {
  contacts.save()
  console.error('\nErro:', err.message)
  process.exit(1)
}
