import { ApiError } from './api'

export function isApiError(e: unknown, ...statuses: number[]): e is ApiError {
  return e instanceof ApiError && statuses.includes(e.status)
}
