/**
 * Valida o parâmetro `next` usado nos links de e-mail do Supabase
 * (confirmação de cadastro e redefinição de senha).
 *
 * Só aceita caminho interno absoluto ("/dashboard", "/reset-password").
 * Qualquer coisa que possa virar open redirect — URL absoluta,
 * protocol-relative ("//evil.com"), backslash ("/\evil.com", que alguns
 * navegadores normalizam para "//") ou esquema ("javascript:...") —
 * cai no fallback.
 */
export function safeNextPath(
  next: string | null | undefined,
  fallback = '/dashboard'
): string {
  if (!next) return fallback;
  if (!next.startsWith('/')) return fallback;
  if (next.startsWith('//') || next.startsWith('/\\')) return fallback;
  if (next.includes('\\')) return fallback;
  // Caracteres de controle nunca fazem parte de um caminho legítimo.
  if (/[\u0000-\u001f\u007f]/.test(next)) return fallback;
  return next;
}
