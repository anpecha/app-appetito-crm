/**
 * Pure broadcast helpers shared by the wizard (browser) and the
 * server-side sender. BUG-024: variables from a previously selected
 * template must never leak into a new template's parameter list.
 */

export type VariableMapping =
  | { type: 'static'; value: string }
  | { type: 'field'; value: string }
  | { type: 'custom_field'; value: string }

export interface BroadcastContactLike {
  name?: string | null
  phone?: string | null
  email?: string | null
  company?: string | null
}

/** Placeholder keys ("1", "2", …) present in a template body, sorted. */
export function templatePlaceholderKeys(bodyText: string): string[] {
  const matches = bodyText.match(/\{\{(\d+)\}\}/g) ?? []
  const keys = [...new Set(matches.map((m) => m.replace(/[{}]/g, '')))]
  return keys.sort((a, b) => Number(a) - Number(b))
}

/**
 * Keep only the mappings for placeholders the CURRENT template has,
 * in placeholder order. Switching templates therefore drops stale
 * variables instead of sending extra parameters to Meta (BUG-024).
 */
export function pruneVariables(
  variables: Record<string, VariableMapping>,
  bodyText: string,
): Record<string, VariableMapping> {
  const pruned: Record<string, VariableMapping> = {}
  for (const key of templatePlaceholderKeys(bodyText)) {
    if (variables[key]) pruned[key] = variables[key]
  }
  return pruned
}

/** True when every placeholder is mapped to a non-empty source. */
export function variablesComplete(
  variables: Record<string, VariableMapping>,
  bodyText: string,
): boolean {
  return templatePlaceholderKeys(bodyText).every((key) => {
    const v = variables[key]
    return Boolean(v && v.value.trim() !== '')
  })
}

export function resolveVariables(
  variables: Record<string, VariableMapping>,
  contact: BroadcastContactLike,
  customValues?: Map<string, string>,
  bodyText?: string,
): string[] {
  const keys = bodyText
    ? templatePlaceholderKeys(bodyText)
    : Object.keys(variables).sort((a, b) => Number(a) - Number(b))
  return keys.map((key) => {
    const v = variables[key]
    if (!v) return ''
    if (v.type === 'static') return v.value
    if (v.type === 'field') {
      const fieldMap: Record<string, string | null | undefined> = {
        name: contact.name,
        phone: contact.phone,
        email: contact.email,
        company: contact.company,
      }
      return fieldMap[v.value] ?? ''
    }
    return customValues?.get(v.value) ?? ''
  })
}

/**
 * Parse a CSV audience upload (BUG-022). Accepts comma or semicolon
 * delimiters (Brazilian Excel exports use ';'), an optional header
 * row (phone/telefone/numero/whatsapp, name/nome), quoted fields and
 * a UTF-8 BOM. Rows without a plausible phone are skipped; phones
 * are de-duplicated keeping the first occurrence.
 */
export function parseAudienceCsv(
  text: string,
): { phone: string; name?: string }[] {
  const clean = text.replace(/^\uFEFF/, '')
  const lines = clean.split(/\r?\n/).filter((l) => l.trim() !== '')
  if (lines.length === 0) return []

  const delimiter = lines[0].includes(';') ? ';' : ','
  const splitLine = (line: string): string[] => {
    const cells: string[] = []
    let current = ''
    let inQuotes = false
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          current += '"'
          i++
        } else if (ch === '"') {
          inQuotes = false
        } else {
          current += ch
        }
      } else if (ch === '"') {
        inQuotes = true
      } else if (ch === delimiter) {
        cells.push(current.trim())
        current = ''
      } else {
        current += ch
      }
    }
    cells.push(current.trim())
    return cells
  }

  const phoneHeaders = ['phone', 'telefone', 'numero', 'número', 'whatsapp', 'celular']
  const nameHeaders = ['name', 'nome']
  let phoneIdx = 0
  let nameIdx = -1
  let startRow = 0

  const first = splitLine(lines[0]).map((c) => c.toLowerCase())
  const headerPhone = first.findIndex((c) => phoneHeaders.includes(c))
  if (headerPhone >= 0) {
    phoneIdx = headerPhone
    nameIdx = first.findIndex((c) => nameHeaders.includes(c))
    startRow = 1
  } else if (first.length > 1 && /\d/.test(first[1]) && !/\d/.test(first[0])) {
    // No header, "name,phone" order.
    nameIdx = 0
    phoneIdx = 1
  } else if (first.length > 1) {
    nameIdx = 1
  }

  const seen = new Set<string>()
  const result: { phone: string; name?: string }[] = []
  for (let i = startRow; i < lines.length; i++) {
    const cells = splitLine(lines[i])
    const phone = (cells[phoneIdx] ?? '').trim()
    const digits = phone.replace(/\D/g, '')
    if (digits.length < 8 || seen.has(digits)) continue
    seen.add(digits)
    const name = nameIdx >= 0 ? cells[nameIdx]?.trim() : undefined
    result.push(name ? { phone, name } : { phone })
  }
  return result
}
