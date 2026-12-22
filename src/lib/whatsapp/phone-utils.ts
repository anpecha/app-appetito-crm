/**
 * Sanitize phone number for Meta WhatsApp API.
 * Meta requires digits only — no + prefix, no spaces, no dashes.
 * e.g. "+370 63949836" → "37063949836"
 */
export function sanitizePhoneForMeta(phone: string): string {
  if (!phone) return ''
  return phone.replace(/\D/g, '')
}

/**
 * Normalize phone number by removing all non-digit characters.
 * Used for comparing phone numbers in different formats.
 */
export function normalizePhone(phone: string): string {
  if (!phone) return ''
  return phone.replace(/\D/g, '')
}

/**
 * Compare two phone numbers accounting for trunk prefix differences.
 * e.g. "370063949836" (with trunk 0) matches "37063949836" (without trunk 0)
 * by comparing the last 8 digits.
 */
export function phonesMatch(phone1: string, phone2: string): boolean {
  const n1 = normalizePhone(phone1)
  const n2 = normalizePhone(phone2)
  if (n1 === n2) return true
  if (n1.length >= 8 && n2.length >= 8) {
    return n1.slice(-8) === n2.slice(-8)
  }
  return false
}

/**
 * Candidate stored forms of a phone number, for an indexed
 * `.in('phone', variants)` contact lookup (BUG-009) instead of
 * loading every contact of the tenant and matching in memory.
 *
 * WhatsApp delivers the sender as bare international digits
 * (e.g. "5598984349284"), but the same contact may have been stored
 * manually/imported as:
 *   - without the Brazil country code ("98984349284"),
 *   - without the mobile 9th digit ("559884349284" / "9884349284"),
 *   - with a leading "+",
 *   - in a common formatted shape ("+55 98 98434-9284",
 *     "(98) 98434-9284", ...).
 *
 * The 9th-digit toggle only applies to Brazilian shapes
 * (55 + DDD + 8/9-digit subscriber, or DDD + subscriber) and only
 * when the subscriber looks like a mobile (9-digit starting with 9,
 * or 8-digit starting 6-9), so a landline never aliases onto an
 * unrelated mobile. Non-BR numbers yield just the digits and the
 * "+"-prefixed form. The exact delivered form comes first.
 */
export function contactPhoneLookupVariants(phone: string): string[] {
  const digits = normalizePhone(phone)
  if (!digits) return []

  const seen = new Set<string>()
  const push = (v: string) => {
    if (v && !seen.has(v)) seen.add(v)
  }

  // Reduce to Brazilian national forms (DDD + subscriber) when the
  // shape allows it; `national` stays null for non-BR numbers.
  let national: string | null = null
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
    national = digits.slice(2)
  } else if (digits.length === 10 || digits.length === 11) {
    // Bare DDD + subscriber, but only when the shape is plausibly
    // Brazilian (DDD 11-99; 9-digit subscriber starting with 9, or
    // 8-digit starting 2-9) so other countries' numbers of the same
    // length don't sprout nonsense "55..." candidates.
    const ddd = Number(digits.slice(0, 2))
    const subscriber = digits.slice(2)
    const plausible =
      ddd >= 11 &&
      (subscriber.length === 9
        ? subscriber.startsWith('9')
        : /^[2-9]/.test(subscriber))
    if (plausible) national = digits
  }

  const nationalForms: string[] = []
  if (national) {
    nationalForms.push(national)
    const ddd = national.slice(0, 2)
    const subscriber = national.slice(2)
    if (subscriber.length === 9 && subscriber.startsWith('9')) {
      nationalForms.push(ddd + subscriber.slice(1))
    } else if (subscriber.length === 8 && /^[6-9]/.test(subscriber)) {
      nationalForms.push(ddd + '9' + subscriber)
    }
  }

  // Exact form first, then every national form with/without the
  // country code and with/without "+".
  push(digits)
  push('+' + digits)
  for (const form of nationalForms) {
    push(form)
    push('55' + form)
    push('+55' + form)
  }

  // Common formatted shapes for manually-entered BR contacts.
  for (const form of nationalForms) {
    const ddd = form.slice(0, 2)
    const subscriber = form.slice(2)
    const splitAt = subscriber.length - 4
    const pretty = `${subscriber.slice(0, splitAt)}-${subscriber.slice(splitAt)}`
    push(`+55 ${ddd} ${pretty}`)
    push(`55 ${ddd} ${pretty}`)
    push(`+55 (${ddd}) ${pretty}`)
    push(`(${ddd}) ${pretty}`)
    push(`${ddd} ${pretty}`)
    push(`${ddd}${pretty}`)
  }

  return [...seen]
}

/**
 * Validate phone number is E.164-like format (7-15 digits starting with non-zero).
 * Accepts with or without + prefix.
 */
export function isValidE164(phone: string): boolean {
  return /^\+?[1-9]\d{6,14}$/.test(phone)
}

/**
 * Generate plausible phone number variants for retry when Meta's
 * sandbox rejects a number with error #131030 ("not in allowed list").
 *
 * Many countries use a "trunk prefix" 0 for domestic dialing that is
 * meant to be dropped in international format (e.g. Lithuanian
 * "+370 063 949 836" domestically → "+370 63 949 836" international).
 * But some sandboxes register the number with the trunk 0 included,
 * causing sends to the correct international format to fail.
 *
 * This helper yields up to 3 variants:
 *   1. The original sanitized number (first attempt)
 *   2. With a trunk 0 inserted after the country code
 *   3. With a trunk 0 removed after the country code
 *
 * Country-code lengths of 1, 2, and 3 digits are tried because we
 * don't know the user's country ahead of time.
 *
 * @param sanitized - digits-only phone number (from sanitizePhoneForMeta)
 * @returns deduplicated list of variants, original first
 */
export function phoneVariants(sanitized: string): string[] {
  if (!sanitized) return []
  const seen = new Set<string>()
  const push = (v: string) => {
    if (v && !seen.has(v)) seen.add(v)
  }

  // 1. Original
  push(sanitized)

  // 2. Insert a 0 after each plausible country-code length
  for (const ccLen of [1, 2, 3]) {
    if (sanitized.length <= ccLen) continue
    const cc = sanitized.slice(0, ccLen)
    const rest = sanitized.slice(ccLen)
    if (!rest.startsWith('0')) {
      push(cc + '0' + rest)
    }
  }

  // 3. Remove a leading 0 after each plausible country-code length
  for (const ccLen of [1, 2, 3]) {
    if (sanitized.length <= ccLen + 1) continue
    const cc = sanitized.slice(0, ccLen)
    const rest = sanitized.slice(ccLen)
    if (rest.startsWith('0')) {
      push(cc + rest.slice(1))
    }
  }

  return [...seen]
}

/**
 * Returns true when the Meta API error indicates the recipient
 * phone number isn't in the allowed list (sandbox restriction).
 * Detected via error code 131030 or the standard error text.
 */
export function isRecipientNotAllowedError(message: string): boolean {
  return /131030|not in allowed list|not in the allowed list/i.test(message)
}
