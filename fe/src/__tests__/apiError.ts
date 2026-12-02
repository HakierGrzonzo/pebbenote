import { ApiError } from '@/api'

export function apiError(status: number, body: unknown = {}) {
  return new ApiError(
    { method: 'GET', url: '' },
    { url: '', ok: false, status, statusText: '', body },
    `HTTP ${status}`,
  )
}
