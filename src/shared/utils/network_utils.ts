export const LOCAL_PROVIDER_TIMEOUT_MS = 300_000

/**
 * 检查 URL 是否指向本地主机
 * @param url 要检查的 URL
 * @returns 如果是本地主机则返回 true
 */
export function isLocalHost(url: string): boolean {
  try {
    const { hostname, protocol } = new URL(url)
    if (protocol !== 'http:' && protocol !== 'https:') return false
    if (hostname === 'localhost' || hostname === '[::1]') return true
    if (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostname)) return false
    const [first, second] = hostname.split('.').map(Number)
    return first === 127 || first === 10 || (first === 192 && second === 168) || (first === 172 && second >= 16 && second <= 31)
  } catch (_) {
    /* ignore malformed URL */
    return false
  }
}
