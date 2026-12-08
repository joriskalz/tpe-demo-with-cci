import { useState, type FormEvent } from 'react'
import type { Translate } from './architecture'

export function CustomerEntry({
  t,
  signedIn,
  save,
}: {
  t: Translate
  signedIn: boolean
  save: (phone: string, name: string) => Promise<Response>
}) {
  const [status, setStatus] = useState<
    'idle' | 'saving' | 'saved' | 'invalid' | 'auth' | 'error'
  >('idle')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (status === 'saving') return
    const form = event.currentTarget
    const data = new FormData(form)
    setStatus('saving')
    try {
      const response = await save(
        String(data.get('phone')),
        String(data.get('name')),
      )
      if (response.ok) form.reset()
      setStatus(
        response.ok
          ? 'saved'
          : response.status === 400
            ? 'invalid'
            : response.status === 401
              ? 'auth'
              : 'error',
      )
    } catch {
      setStatus('error')
    }
  }
  return (
    <form
      className="customer-form"
      aria-labelledby="customer-heading"
      method="post"
      onSubmit={submit}
      onInput={() => {
        if (status !== 'saving') setStatus('idle')
      }}
    >
      <p>
        {t(
          'Save the caller’s number and name for recognition on incoming calls. Saving the same number updates its name.',
          'Speichere Nummer und Namen, um die Person bei eingehenden Anrufen zu erkennen. Erneutes Speichern aktualisiert den Namen.',
        )}
      </p>
      <fieldset disabled={!signedIn || status === 'saving'}>
        <legend className="sr-only">
          {t('Customer details', 'Kundendaten')}
        </legend>
        <label htmlFor="customer-phone">
          {t('Caller number', 'Rufnummer')}
        </label>
        <input
          type="tel"
          id="customer-phone"
          name="phone"
          required
          maxLength={48}
          aria-describedby="phone-format"
        />
        <small id="phone-format">
          {t(
            'Include the plus sign and country code.',
            'Bitte mit Pluszeichen und Ländervorwahl eingeben.',
          )}
        </small>
        <label htmlFor="customer-name">
          {t('Customer name', 'Kundenname')}
        </label>
        <input id="customer-name" name="name" required maxLength={100} />
        <button type="submit" className="primary">
          {status === 'saving'
            ? t('Saving…', 'Wird gespeichert …')
            : t('Save customer', 'Kunden speichern')}
        </button>
      </fieldset>
      <p role="status">
        {!signedIn || status === 'auth'
          ? t(
              'Sign in with Teams to save customer details.',
              'Melde dich mit Teams an, um Kundendaten zu speichern.',
            )
          : status === 'saved'
            ? t('Customer saved.', 'Kunde gespeichert.')
            : status === 'invalid'
              ? t(
                  'Enter a name and an international phone number with its country code.',
                  'Gib einen Namen und eine internationale Rufnummer mit Ländervorwahl ein.',
                )
              : status === 'error'
                ? t(
                    'Could not save the customer. Please try again.',
                    'Speichern fehlgeschlagen. Bitte erneut versuchen.',
                  )
                : ''}
      </p>
    </form>
  )
}
