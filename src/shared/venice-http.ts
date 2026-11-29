export const veniceHttpPrefix = '/venice/api/v1'
export const veniceApiBase = 'https://api.venice.ai/api/v1'
export const veniceHttpMethods = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
export const veniceHttpMaxBytes = 50 * 1024 * 1024
export const veniceHttpVideoJsonMaxBytes = 68 * 1024 * 1024
const credentialManagement = /^\/(?:api[_-]?keys|keys|x402|accounts?|users?|auth|admin)(?:\/|$)/i
const keyInformation = new Set(['/api_keys/rate_limits', '/api_keys/rate_limit_logs'])

export function veniceInferencePath(method: string, path: string) {
  return path.length <= 300 && /^\/[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/.test(path) &&
    (!credentialManagement.test(path) || ['GET', 'HEAD'].includes(method) && keyInformation.has(path))
}

export function veniceHttpReadOnly(method: string) {
  return method === 'GET' || method === 'HEAD'
}

export function veniceHttpBodyLimit(path: string, contentType?: string) {
  return path.startsWith('/video/') && /^application\/json\b/i.test(contentType ?? '') ? veniceHttpVideoJsonMaxBytes : veniceHttpMaxBytes
}
