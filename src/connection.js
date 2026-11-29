// Conexão compartilhada com o WhatsApp (Baileys 7.x).
// - Guarda a sessão em auth/ (useMultiFileAuthState).
// - Reconecta sozinho quando o WhatsApp pede restart (normal após escanear o QR)
//   ou quando a conexão cai, com backoff, até um limite de tentativas.
// - Não envia mensagens nem escuta mensagens: só abre o socket.
import makeWASocket, { DisconnectReason, useMultiFileAuthState } from '@whiskeysockets/baileys'
import pino from 'pino'
import qrcode from 'qrcode-terminal'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const AUTH_DIR = path.join(ROOT, 'auth')
export const OUTPUT_DIR = path.join(ROOT, 'output')

/** true se já existe uma sessão pareada salva em auth/. */
export function hasSession() {
  try { const c = JSON.parse(fs.readFileSync(path.join(AUTH_DIR, 'creds.json'), 'utf8')); return !!(c.account && c.me?.id) }
  catch { return false }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * Abre a conexão e resolve com o socket quando estiver "open".
 * @param {object} opts
 * @param {boolean} opts.allowQr  true no login; false nos demais scripts (falha se não houver sessão)
 * @param {number}  opts.maxRetries tentativas de reconexão por queda de rede
 * @param {(sock) => void} [opts.onSocket] chamado a cada socket criado (para ligar ouvintes de eventos)
 * @param {(qr:string) => void} [opts.onQr] recebe o QR (padrão: desenha no terminal)
 * @param {string} [opts.phone] se informado (só dígitos com DDI), usa código de pareamento em vez de QR
 * @param {(code:string) => void} [opts.onPairingCode] recebe o código de pareamento
 */
export function connect({ allowQr = false, maxRetries = 5, onSocket, onQr, phone, onPairingCode } = {}) {
  return new Promise((resolve, reject) => {
    let attempt = 0
    let settled = false // depois de aberto, quedas não reconectam aqui: quem chamou decide (ver withReconnect)
    let pairingRequested = false

    const start = async () => {
      const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR)
      const sock = makeWASocket({
        auth: state,
        logger: pino({ level: 'silent' }),
        markOnlineOnConnect: false, // não aparecer "online" para os contatos
        syncFullHistory: false
      })
      sock.ev.on('creds.update', saveCreds)
      onSocket?.(sock)

      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update

        if (qr) {
          if (!allowQr) {
            settled = true
            sock.end(undefined)
            return reject(new Error('Sessão não encontrada ou expirada. Rode antes: npm run login'))
          }
          if (phone && !sock.authState.creds.registered) {
            // Código de pareamento (README do Baileys: requestPairingCode, só dígitos com DDI).
            if (!pairingRequested) {
              pairingRequested = true
              try {
                const code = await sock.requestPairingCode(String(phone).replace(/\D/g, ''))
                onPairingCode ? onPairingCode(code) : console.log(`Código de pareamento: ${code}`)
              } catch (err) {
                settled = true
                sock.end(undefined)
                return reject(new Error('Não foi possível gerar o código. Confira o número (com DDI e DDD).'))
              }
            }
          } else if (onQr) {
            onQr(qr)
          } else {
            console.log('\nEscaneie o QR code abaixo no celular:')
            console.log('WhatsApp > Configurações > Aparelhos conectados > Conectar um aparelho\n')
            qrcode.generate(qr, { small: true })
          }
        }

        if (connection === 'open') {
          attempt = 0
          settled = true
          return resolve(sock)
        }

        if (connection === 'close') {
          if (settled) {
            sock.isClosed = true
            return
          }
          const code = lastDisconnect?.error?.output?.statusCode
          if (code === DisconnectReason.loggedOut) {
            return reject(new Error(
              'O WhatsApp encerrou esta sessão (logout). Apague a pasta auth/ e rode npm run login de novo.'))
          }
          if (code === DisconnectReason.forbidden) {
            return reject(new Error('Conexão recusada pelo WhatsApp (403). Possível restrição no número; pare e verifique no celular.'))
          }
          if (code === DisconnectReason.connectionReplaced) {
            return reject(new Error('Outra conexão com esta mesma sessão foi aberta (440). Feche outros scripts e tente de novo.'))
          }
          if (code === DisconnectReason.restartRequired) {
            // Esperado logo após escanear o QR: o WhatsApp pede para reabrir o socket.
            return start().catch(reject)
          }
          attempt++
          if (attempt > maxRetries) {
            return reject(new Error(`Conexão caiu ${attempt - 1} vezes seguidas (último código: ${code}). Desisti.`))
          }
          const wait = Math.min(30000, 2000 * 2 ** (attempt - 1))
          console.warn(`Conexão fechada (código ${code}). Tentativa ${attempt}/${maxRetries} em ${wait / 1000}s...`)
          await sleep(wait)
          start().catch(reject)
        }
      })
    }

    start().catch(reject)
  })
}

/** Fecha o socket sem fazer logout (a sessão continua salva em auth/). */
export async function closeQuietly(sock) {
  try { sock.end(undefined) } catch {}
  await sleep(500)
}

/**
 * Executa fn(sock) com retry. Se a conexão tiver caído, reconecta antes de tentar de novo.
 * Retorna { result, sock } (o sock pode ser um novo após reconexão).
 */
export async function withReconnect(sock, fn, { tries = 3, label = 'operação', connectOpts = {} } = {}) {
  let lastErr
  for (let i = 1; i <= tries; i++) {
    try {
      if (sock.isClosed) {
        console.warn('Conexão caiu; reconectando...')
        sock = await connect(connectOpts)
      }
      return { result: await fn(sock), sock }
    } catch (err) {
      lastErr = err
      const code = err?.output?.statusCode
      if (code === 401 || code === 403) throw err // logout/bloqueio: não insistir
      const wait = 3000 * i
      console.warn(`Falha em ${label} (${err.message}). Tentativa ${i}/${tries}${i < tries ? `, nova tentativa em ${wait / 1000}s` : ''}.`)
      if (i < tries) await sleep(wait)
    }
  }
  throw lastErr
}
