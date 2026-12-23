const PATHS = {
  pencil: 'M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
  save: 'M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2zM17 21v-8H7v8M7 3v5h8',
  // a clipboard checklist: three boxes with a line each (the tick is drawn below)
  test:
    'M7.5 3.5H4.5A1.5 1.5 0 0 0 3 5v16.5A1.5 1.5 0 0 0 4.5 23h15a1.5 1.5 0 0 0 1.5-1.5V5a1.5 1.5 0 0 0-1.5-1.5h-3' +
    'M7.5 3h3a1.5 1.5 0 0 1 3 0h3v3h-9z' +
    'M9 8.5H6V12h3.5v-1.5M13 10.5h5' +
    'M6 13.5h3.5V17H6zM13 15.25h5' +
    'M6 18h3.5v3.5H6zM13 19.75h5',
}

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === 'test' ? 1.2 : 2} // finer, it has more detail
      className={`icon-${name}`}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
      {/* the tick on the top box, thinner than the rest */}
      {name === 'test' && <path d="M7.3 9.8l1.3 1.4 3-3.7" strokeWidth="1" />}
    </svg>
  )
}
