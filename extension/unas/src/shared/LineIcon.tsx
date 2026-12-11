const paths = {
  activity: 'M8 16V4m-3 3 3-3 3 3m5 1v12m-3-3 3 3 3-3',
  add: 'M12 5v14M5 12h14',
  app: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  arrowLeft: 'm14 7-5 5 5 5',
  arrowRight: 'm10 7 5 5-5 5',
  bell: 'M5 17h14l-2-3V9a5 5 0 0 0-10 0v5l-2 3Zm5 3a2 2 0 0 0 4 0',
  check: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Zm-14 0 3 3 5-6',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 6v6l4 2',
  columns: 'M3 4h18v16H3zM9 4v16m6-16v16',
  cup: 'M4 8h13v6a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4Zm13 1h2a2 2 0 0 1 0 4h-2M6 4v1m4-1v1m4-1v1',
  doubleUp: 'm6 11 6-6 6 6M6 18l6-6 6 6',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4',
  error: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Zm-10-5v6m0 4h.01',
  external: 'M13 4h7v7m0-7-8 8m-2-7H4v15h15v-6',
  folder: 'M3 5h6l2 3h10v12H3zM12 11v6m-3-3h6',
  gear: 'm10 3-.8 2.4-2 .9L5 5.2 3 8.6l1.8 1.7v2.4L3 14.4l2 3.4 2.2-1.1 2 .9L10 20h4l.8-2.4 2-.9 2.2 1.1 2-3.4-1.8-1.7v-2.4L21 8.6l-2-3.4-2.2 1.1-2-.9L14 3z M15 11.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  list: 'M8 5h13M8 12h13M8 19h13M3 5h.01M3 12h.01M3 19h.01',
  more: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM7 12h.01m4.99 0h.01m4.99 0h.01',
  package: 'M4 5h16v14H4zM4 9h16m-8 2v5m-2-2 2 2 2-2',
  pause: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM10 8v8m4-8v8',
  play: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM10 8l6 4-6 4z',
  refresh: 'M20 5v5h-5m5 0a8 8 0 1 0 .4 5',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  share: 'M8 11l8-5M8 13l8 5M8 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm14-8a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm0 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  sort: 'M7 4v16m-4-4 4 4 4-4M12 5h9m-9 4h6m-6 4h3',
  star: 'm12 3 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',
  trash: 'M3 6h18M9 6V3h6v3m4 0-1 15H6L5 6m5 4v7m4-7v7',
  upload: 'M12 16V4m-5 5 5-5 5 5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4',
  user: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2Z',
} as const

export function LineIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  )
}
