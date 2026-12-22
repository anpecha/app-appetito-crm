import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { routing } from './i18n/routing'

type Locale = (typeof routing.locales)[number]

function isLocale(value: string | undefined): value is Locale {
  return (
    value !== undefined &&
    (routing.locales as readonly string[]).includes(value)
  )
}

const PROTECTED_PATHS = [
  '/dashboard',
  '/inbox',
  '/contacts',
  '/pipelines',
  '/broadcasts',
  '/automations',
  '/flows',
  '/settings',
  '/admin',
  '/billing',
  '/onboarding',
]

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl

  // BUG-011: URL antiga/compartilhada com prefixo de locale
  // (/en-US/login) não é mais 404 — redireciona para o caminho sem
  // prefixo e grava o locale no cookie, que passa a valer dali em diante.
  const segments = pathname.split('/').filter(Boolean)
  if (segments.length > 0 && isLocale(segments[0])) {
    const url = request.nextUrl.clone()
    url.pathname = '/' + segments.slice(1).join('/')
    const response = NextResponse.redirect(url)
    response.cookies.set('NEXT_LOCALE', segments[0], {
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 365,
    })
    return response
  }

  // Locale por cookie (padrão pt-BR), injetado no header que o
  // next-intl lê no servidor. Sem detecção por Accept-Language:
  // visitante en/es vê o padrão em vez de cair em 404.
  const cookieLocale = request.cookies.get('NEXT_LOCALE')?.value
  const locale: Locale = isLocale(cookieLocale)
    ? cookieLocale
    : routing.defaultLocale
  request.headers.set('X-NEXT-INTL-LOCALE', locale)

  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const { data: { user } } = await supabase.auth.getUser()

  if (user && (pathname === '/' || pathname === '/login' || pathname === '/signup' || pathname === '/forgot-password')) {
    const url = request.nextUrl.clone()
    url.pathname = '/dashboard'
    return NextResponse.redirect(url)
  }

  if (!user && PROTECTED_PATHS.some(p => pathname === p || pathname.startsWith(p + '/'))) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return NextResponse.redirect(url)
  }

  return supabaseResponse
}

export const config = {
  // BUG-084: API, callback de auth e estáticos fora do middleware —
  // as rotas /api/* autenticam por conta própria e nunca devem ser
  // redirecionadas (webhooks, MCP, v1, crons).
  matcher: [
    '/((?!api|auth|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml)$).*)',
  ],
}
