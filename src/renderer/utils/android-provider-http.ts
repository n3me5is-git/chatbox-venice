import { Capacitor } from '@capacitor/core'
import { forkT } from '@/i18n/fork'

export function getAndroidProviderHttp(value: string) {
  if (!/^http:/i.test(value.trimStart()) || Capacitor.getPlatform() !== 'android') return undefined

  try {
    const url = new URL(value)
    if (url.username || url.password) return 'blocked'
    const { hostname } = url
    // IP literals avoid DNS aliases that can resolve to a public address.
    if (hostname === 'localhost' || hostname === '[::1]') return 'local'
    if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostname)) {
      const [first, second] = hostname.split('.').map(Number)
      if (first === 127 || first === 10 || (first === 192 && second === 168) || (first === 172 && second >= 16 && second <= 31)) {
        return 'local'
      }
    }
  } catch {
    // Invalid cleartext endpoints receive the same actionable message.
  }
  return 'blocked'
}

export function androidProviderHttpAddressError() {
  return forkT('Android allows HTTP only for localhost or a private IP address. Use HTTPS for other addresses.')
}

export function androidProviderHttpRedirectError() {
  return forkT('Android blocked a redirect from the local HTTP provider. Enter the final API URL in the provider settings.')
}
