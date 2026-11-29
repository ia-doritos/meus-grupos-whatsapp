// Modelos de mensagem salvos em data/modelos.json (fica no computador; não vai para o GitHub).
// Variáveis aceitas no texto: {nome} (primeiro nome, só no envio individual), {nome_do_grupo}, {data}.
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

export const DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'data')
const FILE = path.join(DATA_DIR, 'modelos.json')

const EXAMPLES = [
  { id: 'exemplo-pesquisa', nome: 'Convite para pesquisa', texto: 'Olá {nome}! Tudo bem?\n\nGostaríamos muito de ouvir você. Responda nossa pesquisa (leva menos de 5 minutos):\n[cole aqui o link do Google Forms]\n\nSuas respostas são confidenciais. Obrigado!' },
  { id: 'exemplo-boas-vindas', nome: 'Boas-vindas ao grupo', texto: 'Olá! Bem-vindo(a) ao {nome_do_grupo}.\n\nPor aqui vamos compartilhar avisos importantes. Qualquer dúvida, fale com os administradores.' }
]

export function listTemplates() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) } catch { return EXAMPLES }
}
function save(list) {
  fs.mkdirSync(DATA_DIR, { recursive: true })
  fs.writeFileSync(FILE, JSON.stringify(list, null, 2))
}
export function saveTemplate({ id, nome, texto }) {
  nome = String(nome || '').trim(); texto = String(texto || '').trim()
  if (!nome) throw new Error('Dê um nome ao modelo.')
  if (!texto) throw new Error('Escreva o texto da mensagem.')
  if (texto.length > 4000) throw new Error('O texto pode ter no máximo 4.000 caracteres.')
  const list = listTemplates()
  const i = list.findIndex((t) => t.id === id)
  const item = { id: i > -1 ? id : randomUUID(), nome, texto }
  if (i > -1) list[i] = item; else list.unshift(item)
  save(list)
  return item
}
export function deleteTemplate(id) {
  save(listTemplates().filter((t) => t.id !== id))
}
