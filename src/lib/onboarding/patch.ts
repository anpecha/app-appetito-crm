/**
 * Whitelist tipada do PATCH /api/onboarding (BUG-001).
 *
 * A rota usa service role, então o corpo NUNCA pode ser espalhado direto
 * no update: só as colunas abaixo de `tenant_settings` são graváveis pelo
 * cliente. `industry`/`goal` não são colunas — vão para `metadata` com
 * merge sobre o valor atual (sem apagar outras chaves). Qualquer outra
 * chave enviada (ex.: `user_id`, `id`) é descartada em silêncio.
 */

export interface OnboardingPatch {
  company_name?: string | null;
  company_size?: string | null;
  onboarding_completed?: boolean;
  onboarding_step?: number;
  whatsapp_connected?: boolean;
  first_contact_added?: boolean;
  metadata?: Record<string, unknown>;
}

export type ParseOnboardingPatchResult =
  | { ok: true; patch: OnboardingPatch }
  | { ok: false; error: string };

const MAX_TEXT_LENGTH = 500;
// Passos do wizard: 0 company, 1 team, 2 whatsapp, 3 done, 4 concluído.
const MAX_ONBOARDING_STEP = 4;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseText(
  value: unknown,
  field: string,
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (value === null) return { ok: true, value: null };
  if (typeof value !== "string") {
    return { ok: false, error: `${field} must be a string or null` };
  }
  const trimmed = value.trim();
  if (trimmed.length > MAX_TEXT_LENGTH) {
    return { ok: false, error: `${field} is too long` };
  }
  return { ok: true, value: trimmed === "" ? null : trimmed };
}

export function parseOnboardingPatch(
  body: unknown,
  existingMetadata: Record<string, unknown> | null | undefined,
): ParseOnboardingPatchResult {
  if (!isPlainObject(body)) {
    return { ok: false, error: "Body must be a JSON object" };
  }

  const patch: OnboardingPatch = {};
  // industry/goal/metadata só materializam `metadata` se algum deles vier,
  // para um PATCH de outro campo não sobrescrever o metadata existente.
  let metadata: Record<string, unknown> | null = null;
  const ensureMetadata = () => {
    if (metadata === null) {
      metadata = { ...(isPlainObject(existingMetadata) ? existingMetadata : {}) };
    }
    return metadata;
  };

  for (const field of ["company_name", "company_size"] as const) {
    if (field in body) {
      const parsed = parseText(body[field], field);
      if (!parsed.ok) return parsed;
      patch[field] = parsed.value;
    }
  }

  for (const field of [
    "onboarding_completed",
    "whatsapp_connected",
    "first_contact_added",
  ] as const) {
    if (field in body) {
      if (typeof body[field] !== "boolean") {
        return { ok: false, error: `${field} must be a boolean` };
      }
      patch[field] = body[field];
    }
  }

  if ("onboarding_step" in body) {
    const step = body.onboarding_step;
    if (
      typeof step !== "number" ||
      !Number.isInteger(step) ||
      step < 0 ||
      step > MAX_ONBOARDING_STEP
    ) {
      return {
        ok: false,
        error: `onboarding_step must be an integer between 0 and ${MAX_ONBOARDING_STEP}`,
      };
    }
    patch.onboarding_step = step;
  }

  if ("metadata" in body) {
    if (!isPlainObject(body.metadata)) {
      return { ok: false, error: "metadata must be an object" };
    }
    Object.assign(ensureMetadata(), body.metadata);
  }

  for (const field of ["industry", "goal"] as const) {
    if (field in body) {
      const parsed = parseText(body[field], field);
      if (!parsed.ok) return parsed;
      ensureMetadata()[field] = parsed.value;
    }
  }

  if (metadata !== null) patch.metadata = metadata;

  if (Object.keys(patch).length === 0) {
    return { ok: false, error: "No valid onboarding fields provided" };
  }

  return { ok: true, patch };
}
