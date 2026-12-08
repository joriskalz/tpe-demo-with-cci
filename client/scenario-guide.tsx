import { useEffect, useRef, useState, type ReactNode } from 'react'
import { scenarios } from '../server/scenarios'
import type { Translate } from './architecture'

export function ToolbarPanel({
  t,
  id,
  titleId,
  label,
  icon,
  title,
  open,
  setOpen,
  children,
}: {
  t: Translate
  id: string
  titleId: string
  label: string
  icon?: ReactNode
  title: string
  open: boolean
  setOpen: (open: boolean) => void
  children: ReactNode
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!open) return
    const escape = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        document.querySelector(':popover-open')
      )
        return
      if (panel.current?.contains(document.activeElement))
        trigger.current?.focus()
      setOpen(false)
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [open, setOpen])
  return (
    <>
      <button
        ref={trigger}
        aria-label={icon ? label : undefined}
        title={icon ? label : undefined}
        aria-controls={id}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {icon || label}
      </button>
      <section
        ref={panel}
        hidden={!open}
        aria-labelledby={titleId}
        id={id}
        className="toolbar-panel"
      >
        <div className="panelHead">
          <h2 id={titleId}>{title}</h2>
          <button
            onClick={() => {
              setOpen(false)
              trigger.current?.focus()
            }}
            aria-label={t('Close', 'Schließen')}
          >
            ×
          </button>
        </div>
        {children}
      </section>
    </>
  )
}
export function ScenarioGuide({ t }: { t: Translate }) {
  const [selected, setSelected] = useState(0)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const scenario = scenarios[selected]
  const english = t('en', 'de') === 'en'
  return (
    <>
      <p>
        {t(
          'Use a German question on the demo line. Each reference below has a matching demo record.',
          'Stelle der Demoleitung eine Frage auf Deutsch. Zu jeder Referenz unten gibt es einen Demodatensatz.',
        )}
      </p>
      <div
        className="scenario-tabs"
        role="tablist"
        aria-label={t('Customer scenarios', 'Kundenszenarien')}
      >
        {scenarios.map((s, i) => (
          <button
            key={s.name}
            role="tab"
            id={'guide-' + s.name}
            aria-selected={i === selected}
            tabIndex={i === selected ? 0 : -1}
            ref={(el) => {
              tabs.current[i] = el
            }}
            onClick={() => setSelected(i)}
            onKeyDown={(e) => {
              const last = scenarios.length - 1
              const next = (
                {
                  ArrowRight: (i + 1) % scenarios.length,
                  ArrowLeft: (i + last) % scenarios.length,
                  Home: 0,
                  End: last,
                } as Record<string, number>
              )[e.key]
              if (next === undefined) return
              e.preventDefault()
              setSelected(next)
              tabs.current[next]?.focus()
            }}
          >
            {t(...s.label)}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        aria-labelledby={'guide-' + scenario.name}
        tabIndex={0}
      >
        {Object.entries(scenario.records).map(([ref, result]) => (
          <article key={ref}>
            <strong lang="de">
              „{scenario.question[1].replace('#', ref)}“
            </strong>
            {english && <small>{scenario.question[0].replace('#', ref)}</small>}
            <p>{t(...result)}</p>
          </article>
        ))}
      </div>
      <div className="guide-transfer">
        <b>{t('To test a handoff', 'Übergabe testen')}</b>
        <p lang="de">„Bitte verbinden Sie mich mit einem Menschen.“</p>
      </div>
    </>
  )
}
