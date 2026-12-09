import { Capacitor } from '@capacitor/core'
import { isLocalHost } from '@shared/utils/network_utils'
import { forkT } from '@/i18n/fork'

export function getAndroidProviderHttp(value: string) {
  if (!/^http:/i.test(value.trimStart()) || Capacitor.getPlatform() !== 'android') return undefined

  try {
    const url = new URL(value)
    if (url.username || url.password) return 'blocked'
    // IP literals avoid DNS aliases that can resolve to a public address.
    if (isLocalHost(url.href)) return 'local'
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
