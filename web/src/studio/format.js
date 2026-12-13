/* Small date formatters shared by every list in the panel. */

export function fmtTime(value) {
  if (typeof value !== 'number' || value === 0) return '—'
  const date = new Date(value)
  const pad = n => String(n).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function fmtDate(value) {
  if (typeof value !== 'number' || value === 0) return '—'
  const date = new Date(value)
  const pad = n => String(n).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Token count: 5.2k / 908.5k / 2.5M -- same notation as the host "Token statistics" panel. */
export function fmtTokens(value) {
  const size = Number(value) || 0
  if (size >= 1000000) return (size / 1000000).toFixed(1) + 'M'
  if (size >= 100000) return Math.round(size / 1000) + 'k'
  if (size >= 1000) return (size / 1000).toFixed(1) + 'k'
  return String(Math.round(size))
}

/**
 * Duration: 101ms / 42.6s / 3m41s / 7h12m / 18d21h (compact notation, consistent with "3m41s").
 * Long spans are not written as "27192m60s": over 1 hour uses h/m, over 1 day uses d/h (when a session is woken up after half a month,
 * the wall-clock span really is that long); seconds are rounded first and then carried, so 60 seconds never appears.
 */
export function fmtDuration(ms) {
  const value = Math.max(0, Number(ms) || 0)
  if (value < 1000) return Math.round(value) + 'ms'
  // From 59.5s upward hand over to the minutes path: otherwise toFixed(1) would print "60.0s"
  if (value < 59500) return (value / 1000).toFixed(1) + 's'
  let seconds = Math.round(value / 1000)
  const days = Math.floor(seconds / 86400)
  seconds -= days * 86400
  const hours = Math.floor(seconds / 3600)
  seconds -= hours * 3600
  const minutes = Math.floor(seconds / 60)
  seconds -= minutes * 60
  if (days > 0) return days + 'd' + (hours > 0 ? hours + 'h' : '')
  if (hours > 0) return hours + 'h' + (minutes > 0 ? minutes + 'm' : '')
  return minutes + 'm' + seconds + 's'
}

/**
 * Donut segments: turns [{key, value}] into each segment's arc length and start offset (for the SVG circle dasharray/offset).
 * Pure function that computes the circumference itself, easy to unit test -- zero-length segments still keep their slot, otherwise later segments would shift.
 */
export function donutSegments(parts, radius = 40) {
  const circumference = 2 * Math.PI * radius
  const list = Array.isArray(parts) ? parts : []
  const total = list.reduce((sum, part) => sum + Math.max(0, Number(part?.value ?? 0)), 0)
  let offset = 0
  return list.map(part => {
    const value = Math.max(0, Number(part?.value ?? 0))
    const share = total === 0 ? 0 : value / total
    const length = circumference * share
    const row = { key: String(part?.key ?? ''), length, offset, percent: Math.round(share * 1000) / 10, radius, circumference }
    offset += length
    return row
  })
}
/** Duration (milliseconds → human-readable): seconds under 1 minute, otherwise minutes; "average 2344 seconds" should read "39 minutes". */
export function fmtElapsed(ms) {
  const total = Math.max(0, Math.round((Number(ms) || 0) / 1000))
  if (total < 60) return total + ' s'
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return seconds === 0 ? minutes + ' min' : minutes + ' min ' + seconds + ' s'
}
