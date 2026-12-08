import { detectAll } from 'tinyld'

// CCI may return a language or a locale. The demo channel defaults to German.
export function speechLocale(value: unknown): 'de-DE' | 'en-GB' | undefined {
  if (typeof value !== 'string') return
  const primary = value.trim().toLowerCase().split(/[-_]/)[0]
  if (primary === 'en') return 'en-GB'
  if (primary === 'de') return 'de-DE'
}
export function queuePrompt(kind: 'queue' | 'unavailable', language: unknown) {
  if (speechLocale(language) === 'en-GB')
    return kind === 'queue' ? 'queue-en' : 'unavailable-en'
  return kind === 'queue' ? 'queue' : 'kein-agent'
}

export function callerSpeechLocale(text: string) {
  if ((text.match(/\p{L}+/gu)?.length || 0) < 3) return
  const [best, next] = detectAll(text.slice(0, 1000))
  if (best && best.accuracy >= 0.3 && best.accuracy >= 2 * (next?.accuracy || 0))
    return speechLocale(best.lang)
}

export function queueLocale(
  browserLanguage?: string,
  callerLanguage?: string,
  agentLanguage?: string,
) {
  return (
    speechLocale(callerLanguage) ||
    speechLocale(browserLanguage) ||
    speechLocale(agentLanguage) ||
    'de-DE'
  )
}
