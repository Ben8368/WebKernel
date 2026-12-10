const hongKongTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Hong_Kong',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** @param {string} timestamp */
export function formatReleaseTime(timestamp) {
  const time = Date.parse(timestamp);
  return Number.isFinite(time) ? `${hongKongTime.format(time)} 香港时间 (UTC+8)` : '';
}
