import { useState } from 'react'

/** The ATS's logo, or its name if there is no logo for it. */
export function AtsLogo({ ats }: { ats: string }) {
  const [failed, setFailed] = useState('')
  if (failed === ats) return <>{ats}</>
  return (
    <img
      className="ats-logo"
      src={`/ats_logos/${ats}.png`}
      alt={ats}
      onError={() => setFailed(ats)}
    />
  )
}
