import english from './locales/en.json'

export type Language = 'zh-CN' | 'en'
export type LanguagePreference = Language | 'system'
export type Message = keyof typeof english

export function isLanguagePreference(value: unknown): value is LanguagePreference {
  return value === 'system' || value === 'zh-CN' || value === 'en'
}

// Linux locales may include a region, encoding or modifier. Never change the
// environment inherited by terminals. LANGUAGE may list several preferences.
export function systemLanguage(env: Record<string, string | undefined>, fallback: string): Language {
  const locale = env.LC_ALL || env.LC_MESSAGES || env.LANGUAGE || env.LANG || fallback
  return /^zh(?:$|[-_.@:])/i.test(locale) ? 'zh-CN' : 'en'
}

let active: Language = 'zh-CN'

export function setLanguage(language: Language): void {
  active = language
}

export function language(): Language {
  return active
}

// Only application-owned messages are keys. Substitute once, without interpreting
// dollar signs, braces or other characters from a filename or terminal title.
export function tr(source: Message, ...args: unknown[]): string {
  const text = active === 'en' ? (english[source] ?? source) : source
  return args.length ? text.replace(/\{(\d+)\}/g, (_, i) => String(args[Number(i)])) : text
}
