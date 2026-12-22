import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

import { safeNextPath } from '@/lib/auth/safe-next';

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

  return response;
}
