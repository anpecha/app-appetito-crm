import { defineRouting } from 'next-intl/routing'

// Opção A do BUG-011: sem prefixo de locale na URL (não existe
// src/app/[locale]/). O locale vem do cookie NEXT_LOCALE, lido pelo
// middleware e injetado no header X-NEXT-INTL-LOCALE; sem cookie vale
// o padrão pt-BR. localeDetection desligado para o Accept-Language
// nunca redirecionar um visitante para /en-US/... (404).
export const routing = defineRouting({
  locales: ['en-US', 'pt-BR', 'pt-PT', 'es'],
  defaultLocale: 'pt-BR',
  localePrefix: 'never',
  localeDetection: false,
})
