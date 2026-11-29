// Cache local dos nomes dos contatos (somente leitura do que o WhatsApp sincroniza).
//
// Por que existe: o Baileys não guarda nomes. O nome da agenda chega UMA vez, na
// sincronização logo após escanear o QR (eventos contacts.upsert/update e
// messaging-history.set). Nas conexões seguintes só chegam alterações. Por isso
// gravamos tudo em auth/contacts.json (pasta ignorada pelo git: dado sensível).
import fs from 'node:fs'
import path from 'node:path'
import { AUTH_DIR } from './connection.js'

const FILE = path.join(AUTH_DIR, 'contacts.json')

export function createContactsStore() {
  /** @type {Record<string, {name?:string, notify?:string, verifiedName?:string, lid?:string, phoneNumber?:string}>} */
  let byJid = {}
  try { byJid = JSON.parse(fs.readFileSync(FILE, 'utf8')) } catch {}
  let changes = 0
  let lastChangeAt = Date.now()

  const clean = (jid) => (jid ? String(jid).replace(/:\d+(?=@)/, '') : undefined) // remove ":device"

  function merge(c) {
    if (!c?.id) return
    const keys = new Set([clean(c.id), clean(c.lid), clean(c.phoneNumber)].filter(Boolean))
    for (const k of keys) {
      const cur = byJid[k] || {}
      const next = { ...cur }
      for (const f of ['name', 'notify', 'verifiedName']) if (c[f]) next[f] = c[f]
      if (c.lid) next.lid = clean(c.lid)
      if (c.phoneNumber) next.phoneNumber = clean(c.phoneNumber)
      if (c.id?.endsWith('@lid')) next.lid = clean(c.id)
      if (c.id?.endsWith('@s.whatsapp.net')) next.phoneNumber = clean(c.id)
      if (JSON.stringify(cur) !== JSON.stringify(next)) {
        byJid[k] = next
        changes++
        lastChangeAt = Date.now()
      }
    }
  }

  return {
    /** Liga o cache aos eventos do socket (não envia nada). */
    bind(sock) {
      sock.ev.on('contacts.upsert', (list) => list.forEach(merge))
      sock.ev.on('contacts.update', (list) => list.forEach(merge))
      sock.ev.on('messaging-history.set', ({ contacts }) => (contacts || []).forEach(merge))
      sock.ev.on('lid-mapping.update', ({ lid, pn }) => merge({ id: pn, lid }))
    },
    /** Nome: agenda (name) > perfil (notify) > nome comercial verificado. Vazio se não houver. */
    nameFor(...jids) {
      for (const f of ['name', 'notify', 'verifiedName']) {
        for (const j of jids) {
          const v = byJid[clean(j)]?.[f]
          if (v) return v
        }
      }
      return ''
    },
    /** Número (jid PN) conhecido para um LID, se o cache tiver. */
    pnForLid(lid) {
      return byJid[clean(lid)]?.phoneNumber
    },
    get size() { return Object.keys(byJid).length },
    get changes() { return changes },
    get idleMs() { return Date.now() - lastChangeAt },
    save() {
      fs.mkdirSync(AUTH_DIR, { recursive: true })
      fs.writeFileSync(FILE, JSON.stringify(byJid))
    }
  }
}
