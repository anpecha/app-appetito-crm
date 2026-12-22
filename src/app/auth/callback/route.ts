import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

import { safeNextPath } from '@/lib/auth/safe-next';
import {
  createRecoveryMarker,
  RECOVERY_COOKIE_NAME,
  RECOVERY_MARKER_TTL_SECONDS,
} from '@/lib/auth/recovery-marker';

/**
 * Destino dos links de e-mail do Supabase Auth:
 * - confirmação de cadastro (signup emailRedirectTo)
 * - redefinição de senha (forgot-password redirectTo com ?next=/reset-password)
 *
 * Troca o `code` PKCE por sessão (cookies) e redireciona para `next`
 * validado como caminho interno. Também aceita `token_hash` + `type`
 * (templates de e-mail customizados do Supabase). Qualquer erro volta
 * para o login com ?error=auth_callback, sem vazar detalhe do provedor.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get('code');
  const tokenHash = searchParams.get('token_hash');
  const type = searchParams.get('type');
  const next = safeNextPath(searchParams.get('next'));

  const loginWithError = () =>
    NextResponse.redirect(new URL('/login?error=auth_callback', origin));

  if (searchParams.get('error') || (!code && !tokenHash)) {
    return loginWithError();
  }

  // Resposta de redirect criada antes do client para que os cookies de
  // sessão escritos pelo Supabase SSR caiam nela (mesmo padrão do
  // middleware), em vez de depender do cookie store implícito.
  const response = NextResponse.redirect(new URL(next, origin));

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const { error } = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : await supabase.auth.verifyOtp({
        type: (type ?? 'email') as 'email' | 'recovery' | 'signup',
        token_hash: tokenHash!,
      });

  if (error) {
    return loginWithError();
  }

  // Link de recuperação: emite o marcador assinado que /reset-password
  // exige além da sessão (LIVE-02). Sessão normal logada não tem o
  // marcador e não troca a senha por aquela página sem reautenticação.
  const isRecovery = type === 'recovery' || next === '/reset-password';
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (isRecovery && secret) {
    response.cookies.set(RECOVERY_COOKIE_NAME, createRecoveryMarker(secret), {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: RECOVERY_MARKER_TTL_SECONDS,
      secure: process.env.NODE_ENV === 'production',
    });
  }

  return response;
}
