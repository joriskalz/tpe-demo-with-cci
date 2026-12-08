import { useEffect, useState } from 'react'
import type { Translate } from './architecture'

export function CallCountdown({ until, t }: { until: number, t: Translate }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const refresh = () => setNow(Date.now())
    refresh()
    const interval = setInterval(refresh, 250)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [until])
  const seconds = Math.max(0, Math.ceil((until - now) / 1000))
  return <span className="call-countdown" data-ending={seconds <= 30}>
    {t('Time left', 'Restzeit')} <strong role="timer">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</strong>
  </span>
}
