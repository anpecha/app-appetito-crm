import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Marcador de recuperação de senha (LIVE-02).
 *
 * /auth/callback emite este cookie httpOnly assinado (HMAC) apenas
 * quando o link de e-mail é de recuperação (next=/reset-password ou
 * type=recovery). A página /reset-password exige o marcador válido
 * além da sessão: uma sessão normal já logada, sem passar pelo link,
 * não consegue trocar a senha por ali sem reautenticação, e um cookie
 * forjado pelo cliente não passa na assinatura.
 *
 * O segredo é a service role key (só existe no servidor); o valor do
 * marcador não carrega nenhum dado do usuário, só a expiração.
 */

export const RECOVERY_COOKIE_NAME = "zapiloto-password-recovery";
export const RECOVERY_MARKER_TTL_SECONDS = 15 * 60;

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function createRecoveryMarker(
  secret: string,
  nowMs: number = Date.now(),
): string {
  const expiresAt = Math.floor(nowMs / 1000) + RECOVERY_MARKER_TTL_SECONDS;
  const payload = `v1.${expiresAt}`;
  return `${payload}.${sign(payload, secret)}`;
}

export function verifyRecoveryMarker(
  value: string | undefined | null,
  secret: string | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!value || !secret) return false;
  const parts = value.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;

  const expiresAt = Number(parts[1]);
  if (!Number.isInteger(expiresAt) || expiresAt * 1000 <= nowMs) return false;

  const expected = sign(`v1.${parts[1]}`, secret);
  const given = Buffer.from(parts[2]);
  const wanted = Buffer.from(expected);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}
