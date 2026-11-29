// Escrita de CSV pronto para Google Sheets/Excel: UTF-8 com BOM, separador vírgula, CRLF.
import fs from 'node:fs'
import path from 'node:path'

function cell(v) {
  let s = v === undefined || v === null ? '' : String(v)
  // Evita "injeção de fórmula" ao abrir no Sheets/Excel (texto começando com = + - @).
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function writeCsv(file, header, rows) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const lines = [header, ...rows].map((r) => r.map(cell).join(','))
  fs.writeFileSync(file, '﻿' + lines.join('\r\n') + '\r\n', 'utf8')
}

/** Nome de arquivo seguro em Windows/macOS/Linux. */
export function safeFileName(name, fallback) {
  let s = String(name || '')
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[. ]+|[. ]+$/g, '')
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s = '_' + s
  if (!s) s = fallback
  return Array.from(s).slice(0, 80).join('') // corta por caractere (não quebra emoji)
}
