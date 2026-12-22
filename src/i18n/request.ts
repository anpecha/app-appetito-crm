import { cookies } from 'next/headers'
import { getRequestConfig } from 'next-intl/server'
import { routing } from './routing'

export default getRequestConfig(async ({ requestLocale }) => {
  // O middleware injeta o locale (cookie NEXT_LOCALE ou padrão) no
  // header X-NEXT-INTL-LOCALE, que chega aqui como requestLocale.
  // O cookie é o fallback para qualquer rota que escape do middleware.
  let locale = await requestLocale
  if (!locale || !routing.locales.includes(locale as (typeof routing.locales)[number])) {
    const cookieLocale = (await cookies()).get('NEXT_LOCALE')?.value
    locale =
      cookieLocale &&
      routing.locales.includes(cookieLocale as (typeof routing.locales)[number])
        ? cookieLocale
        : routing.defaultLocale
  }

  return {
    locale,
    messages: (await import(`../../messages/${locale}.json`)).default,
  }
})
