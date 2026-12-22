import { NextResponse, type NextRequest } from "next/server";

import {
  RECOVERY_COOKIE_NAME,
  verifyRecoveryMarker,
} from "@/lib/auth/recovery-marker";

/**
 * Diz à página /reset-password se esta visita veio de um link de
 * recuperação válido (cookie httpOnly assinado emitido por
 * /auth/callback). O cookie não é legível pelo cliente, por isso a
 * verificação é server-side. DELETE limpa o marcador após o uso.
 */
export async function GET(request: NextRequest) {
  const marker = request.cookies.get(RECOVERY_COOKIE_NAME)?.value;
  const recovery = verifyRecoveryMarker(
    marker,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
  );
  return NextResponse.json({ recovery });
}

export async function DELETE() {
  const response = NextResponse.json({ recovery: false });
  response.cookies.set(RECOVERY_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return response;
}
