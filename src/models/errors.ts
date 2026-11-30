import type { FexiosFinalContext } from 'fexios'
import type { MwApiResponse, MwApiResponseError } from '../types.js'

/** Error codes for WikiSaikouError */
export enum WikiSaikouErrorCode {
  HTTP_ERROR = 'HTTP_ERROR',
  LOGIN_FAILED = 'LOGIN_FAILED',
  LOGIN_RETRY_LIMIT_EXCEEDED = 'LOGIN_RETRY_LIMIT_EXCEEDED',
  TOKEN_RETRY_LIMIT_EXCEEDED = 'TOKEN_RETRY_LIMIT_EXCEEDED',
  INVALID_REST_PATH = 'INVALID_REST_PATH',
  INVALID_REST_ENDPOINT = 'INVALID_REST_ENDPOINT',
}

const SENSITIVE_PARAM_KEYS = new Set([
  'lgpassword',
  'password',
  'retype',
  'token',
  'lgtoken',
  'centralauthtoken',
  'oldpassword',
  'newpassword',
  'mailpassword',
])
const SENSITIVE_HEADER_KEYS = new Set([
  'cookie',
  'set-cookie',
  'authorization',
  'proxy-authorization',
  'user-agent',
  'api-user-agent',
  'x-api-key',
  'x-csrf-token',
])
const REDACTED_VALUE = '[REDACTED]'

const hasSensitiveHeader = (headers: unknown): boolean => {
  if (!headers) return false
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    let found = false
    headers.forEach((_, key) => {
      if (SENSITIVE_HEADER_KEYS.has(key.toLowerCase())) found = true
    })
    return found
  }
  if (Array.isArray(headers)) {
    return headers.some(
      (entry) =>
        Array.isArray(entry) &&
        SENSITIVE_HEADER_KEYS.has(String(entry[0]).toLowerCase())
    )
  }
  if (typeof headers === 'object') {
    return Object.keys(headers as Record<string, unknown>).some((key) =>
      SENSITIVE_HEADER_KEYS.has(key.toLowerCase())
    )
  }
  return false
}

const redactSensitiveHeaders = (headers: unknown): unknown => {
  if (!hasSensitiveHeader(headers)) return headers
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    const cloned = new Headers()
    headers.forEach((value, key) => {
      cloned.append(
        key,
        SENSITIVE_HEADER_KEYS.has(key.toLowerCase()) ? REDACTED_VALUE : value
      )
    })
    return cloned
  }
  if (Array.isArray(headers)) {
    return headers.map((entry) => {
      if (
        Array.isArray(entry) &&
        SENSITIVE_HEADER_KEYS.has(String(entry[0]).toLowerCase())
      ) {
        return [entry[0], REDACTED_VALUE]
      }
      return entry
    })
  }
  const cloned: Record<string, unknown> = {
    ...(headers as Record<string, unknown>),
  }
  for (const key of Object.keys(cloned)) {
    if (SENSITIVE_HEADER_KEYS.has(key.toLowerCase())) {
      cloned[key] = REDACTED_VALUE
    }
  }
  return cloned
}

const hasSensitiveUrl = (url: unknown): boolean => {
  if (typeof url !== 'string') return false
  const qIndex = url.indexOf('?')
  if (qIndex === -1) return false
  const hashIndex = url.indexOf('#', qIndex)
  const query =
    hashIndex === -1 ? url.slice(qIndex + 1) : url.slice(qIndex + 1, hashIndex)
  if (!query) return false
  const params = new URLSearchParams(query)
  for (const key of params.keys()) {
    if (SENSITIVE_PARAM_KEYS.has(key.toLowerCase())) return true
  }
  return false
}

const redactSensitiveUrl = (url: unknown): unknown => {
  if (!hasSensitiveUrl(url) || typeof url !== 'string') return url
  try {
    const parsed = new URL(url)
    for (const key of Array.from(new Set(parsed.searchParams.keys()))) {
      if (SENSITIVE_PARAM_KEYS.has(key.toLowerCase())) {
        parsed.searchParams.set(key, REDACTED_VALUE)
      }
    }
    return parsed.toString()
  } catch {
    const qIndex = url.indexOf('?')
    const hashIndex = url.indexOf('#', qIndex)
    const base = url.slice(0, qIndex)
    const query =
      hashIndex === -1
        ? url.slice(qIndex + 1)
        : url.slice(qIndex + 1, hashIndex)
    const hash = hashIndex === -1 ? '' : url.slice(hashIndex)
    const params = new URLSearchParams(query)
    for (const key of Array.from(new Set(params.keys()))) {
      if (SENSITIVE_PARAM_KEYS.has(key.toLowerCase())) {
        params.set(key, REDACTED_VALUE)
      }
    }
    const qs = params.toString()
    return `${base}${qs ? `?${qs}` : ''}${hash}`
  }
}

const redactRawResponse = (raw: unknown): unknown => {
  if (!raw || typeof raw !== 'object') return raw
  const res = raw as {
    status?: unknown
    statusText?: unknown
    ok?: unknown
    url?: unknown
    headers?: unknown
  }
  if (!hasSensitiveHeader(res.headers) && !hasSensitiveUrl(res.url)) return raw
  return {
    status: res.status,
    statusText: res.statusText,
    ok: res.ok,
    url: redactSensitiveUrl(res.url),
    headers: redactSensitiveHeaders(res.headers),
  }
}

const redactResponse = (res: Record<PropertyKey, unknown>) => {
  const rawRes = res.rawResponse as
    | { headers?: unknown; url?: unknown }
    | undefined
  if (
    !hasSensitiveHeader(res.headers) &&
    !hasSensitiveUrl(res.url) &&
    !hasSensitiveHeader(rawRes?.headers) &&
    !hasSensitiveUrl(rawRes?.url)
  ) {
    return res
  }
  const cloned: Record<PropertyKey, unknown> = { ...res }
  if (res.headers !== undefined) {
    cloned.headers = redactSensitiveHeaders(res.headers)
  }
  if (res.url !== undefined) {
    cloned.url = redactSensitiveUrl(res.url)
  }
  if (res.rawResponse !== undefined) {
    cloned.rawResponse = redactRawResponse(res.rawResponse)
  }
  return cloned
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

const hasSensitiveObjectKey = (
  value: unknown,
  visited = new WeakSet<object>()
): boolean => {
  if (!value || typeof value !== 'object') return false
  if (visited.has(value)) return false
  visited.add(value)
  if (Array.isArray(value)) {
    return value.some((item) => hasSensitiveObjectKey(item, visited))
  }
  if (!isPlainRecord(value)) return false
  return Object.entries(value).some(
    ([key, val]) =>
      SENSITIVE_PARAM_KEYS.has(key.toLowerCase()) ||
      hasSensitiveObjectKey(val, visited)
  )
}

const redactSensitiveObject = (
  value: unknown,
  visited = new WeakMap<object, unknown>()
): unknown => {
  if (!value || typeof value !== 'object') return value
  if (visited.has(value)) return visited.get(value)
  if (Array.isArray(value)) {
    const arr: unknown[] = []
    visited.set(value, arr)
    for (const item of value) {
      arr.push(redactSensitiveObject(item, visited))
    }
    return arr
  }
  if (!isPlainRecord(value)) return value
  const cloned: Record<string, unknown> = {}
  visited.set(value, cloned)
  for (const [key, val] of Object.entries(value)) {
    cloned[key] = SENSITIVE_PARAM_KEYS.has(key.toLowerCase())
      ? REDACTED_VALUE
      : redactSensitiveObject(val, visited)
  }
  return cloned
}

const tryParseJsonObject = (raw: string): Record<string, unknown> | null => {
  if (!raw.trimStart().startsWith('{')) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    return isPlainRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

const hasSensitiveKey = (container: unknown): boolean => {
  if (!container) return false
  if (container instanceof URLSearchParams) {
    for (const key of container.keys()) {
      if (SENSITIVE_PARAM_KEYS.has(key.toLowerCase())) return true
    }
    return false
  }
  if (typeof FormData !== 'undefined' && container instanceof FormData) {
    let found = false
    container.forEach((_, key) => {
      if (SENSITIVE_PARAM_KEYS.has(String(key).toLowerCase())) found = true
    })
    return found
  }
  if (typeof container === 'string') {
    const parsedJson = tryParseJsonObject(container)
    if (parsedJson) return hasSensitiveObjectKey(parsedJson)
    const params = new URLSearchParams(container)
    for (const key of params.keys()) {
      if (SENSITIVE_PARAM_KEYS.has(key.toLowerCase())) return true
    }
    return false
  }
  if (typeof container === 'object') {
    return hasSensitiveObjectKey(container)
  }
  return false
}

const redactSensitiveContainer = (container: unknown): unknown => {
  if (!hasSensitiveKey(container)) return container
  if (container instanceof URLSearchParams) {
    const cloned = new URLSearchParams(container)
    for (const key of Array.from(new Set(cloned.keys()))) {
      if (SENSITIVE_PARAM_KEYS.has(key.toLowerCase())) {
        cloned.set(key, REDACTED_VALUE)
      }
    }
    return cloned
  }
  if (typeof FormData !== 'undefined' && container instanceof FormData) {
    const cloned = new FormData()
    container.forEach((value, key) => {
      cloned.append(
        key,
        SENSITIVE_PARAM_KEYS.has(String(key).toLowerCase())
          ? REDACTED_VALUE
          : value
      )
    })
    return cloned
  }
  if (typeof container === 'string') {
    const parsedJson = tryParseJsonObject(container)
    if (parsedJson) {
      return JSON.stringify(redactSensitiveObject(parsedJson))
    }
    const cloned = new URLSearchParams(container)
    for (const key of Array.from(new Set(cloned.keys()))) {
      if (SENSITIVE_PARAM_KEYS.has(key.toLowerCase())) {
        cloned.set(key, REDACTED_VALUE)
      }
    }
    return cloned.toString()
  }
  return redactSensitiveObject(container)
}

/**
 * Copy a Fexios context with sensitive request params redacted.
 *
 * Fexios exposes most ctx fields (`method`, `body`, `url`, ...) as accessor
 * properties, many non-enumerable, whose getters read the ORIGINAL
 * `ctx.request`. Object spread drops the non-enumerable ones and copying the
 * descriptors would keep leaking the original body, so every own key is read
 * into a plain value and the request-derived ones are then overridden.
 */
const redactContext = (ctx: Record<PropertyKey, unknown>) => {
  const req = ctx.request as Record<string, unknown>
  const request: Record<string, unknown> = { ...req, rawRequest: undefined }
  if (req.body !== undefined) request.body = redactSensitiveContainer(req.body)
  if (req.query !== undefined) {
    request.query = redactSensitiveContainer(req.query)
  }
  if (req.headers !== undefined) {
    request.headers = redactSensitiveHeaders(req.headers)
  }
  if (req.url !== undefined) {
    request.url = redactSensitiveUrl(req.url)
  }

  const sanitized = Object.create(Object.getPrototypeOf(ctx))
  for (const key of Reflect.ownKeys(ctx)) {
    if (key === 'app') continue
    let value: unknown
    try {
      value = ctx[key]
    } catch {
      continue // getter may throw before a response exists
    }
    sanitized[key] = value
  }
  sanitized.request = request
  sanitized.rawRequest = undefined
  if (sanitized.rawResponse !== undefined) {
    sanitized.rawResponse = redactRawResponse(sanitized.rawResponse)
  }
  if ('url' in sanitized) sanitized.url = request.url
  if ('body' in sanitized) sanitized.body = request.body
  if ('query' in sanitized) sanitized.query = request.query
  if ('headers' in sanitized) {
    sanitized.headers = redactSensitiveHeaders(sanitized.headers)
  }
  if (sanitized.response && typeof sanitized.response === 'object') {
    sanitized.response = redactResponse(
      sanitized.response as Record<PropertyKey, unknown>
    )
  }
  return sanitized
}

const isSensitiveContext = (value: unknown): boolean => {
  if (!value || typeof value !== 'object') return false
  const ctx = value as {
    url?: unknown
    request?: Record<string, unknown>
    response?: { headers?: unknown; url?: unknown }
    rawResponse?: unknown
  }
  const req = ctx.request
  if (!req || typeof req !== 'object') return false
  const rawRes = ctx.rawResponse as
    | { headers?: unknown; url?: unknown }
    | undefined
  return (
    hasSensitiveKey(req.body) ||
    hasSensitiveKey(req.query) ||
    hasSensitiveHeader(req.headers) ||
    hasSensitiveUrl(req.url) ||
    hasSensitiveUrl(ctx.url) ||
    req.rawRequest !== undefined ||
    hasSensitiveHeader(ctx.response?.headers) ||
    hasSensitiveUrl(ctx.response?.url) ||
    hasSensitiveHeader(rawRes?.headers) ||
    hasSensitiveUrl(rawRes?.url) ||
    'app' in ctx
  )
}

/**
 * Strip credentials, tokens, cookies, and identifying headers from an error
 * cause or a thrown error.
 * - Fexios context: returns a redacted copy.
 * - Error carrying a Fexios `context` (e.g. FexiosError on network failure):
 *   redacts that context in place and returns the same error.
 * @internal
 */
export const sanitizeErrorCause = <T>(
  cause: T,
  visited = new WeakSet<object>()
): T => {
  if (!cause || typeof cause !== 'object') return cause
  if (visited.has(cause)) return cause
  visited.add(cause)

  if (cause instanceof Error) {
    const holder = cause as Error & {
      context?: unknown
      response?: unknown
      rawResponse?: unknown
      cause?: unknown
    }
    if (isSensitiveContext(holder.context)) {
      holder.context = redactContext(
        holder.context as Record<PropertyKey, unknown>
      )
    }
    if (holder.response && typeof holder.response === 'object') {
      holder.response = redactResponse(
        holder.response as Record<PropertyKey, unknown>
      )
    }
    if ('rawResponse' in holder && holder.rawResponse !== undefined) {
      holder.rawResponse = redactRawResponse(holder.rawResponse)
    }
    if (holder.cause !== undefined) {
      const sanitizedCause = sanitizeErrorCause(holder.cause, visited)
      if (sanitizedCause !== holder.cause) {
        try {
          holder.cause = sanitizedCause
        } catch {
          // ignore non-writable cause property
        }
      }
    }
    return cause
  }
  if (!isSensitiveContext(cause)) return cause
  return redactContext(cause as Record<PropertyKey, unknown>) as T
}

/**
 * SDK-level behavioral error (e.g., exhausted token retries, login failures,
 * or invalid REST endpoint/path configuration).
 * MediaWiki server-side API errors use `MediaWikiApiError`.
 */
export class WikiSaikouError extends Error {
  readonly name = 'WikiSaikouError'
  readonly cause?: unknown
  constructor(
    readonly code: WikiSaikouErrorCode,
    readonly message: string = '',
    cause?: unknown
  ) {
    super(message)
    this.cause = sanitizeErrorCause(cause)
  }
  static is(
    data?: unknown,
    code?: WikiSaikouErrorCode
  ): data is WikiSaikouError {
    return data instanceof this && (code === undefined || data.code === code)
  }
}

type RawMwApiError = MwApiResponseError & {
  info?: string
  '*'?: string
}

/**
 * Server-side MediaWiki API business error (response JSON contains `error` or `errors`).
 */
export class MediaWikiApiError extends Error {
  readonly name = 'MediaWikiApiError'
  readonly code: string
  readonly cause?: FexiosFinalContext
  constructor(
    readonly errors: MwApiResponseError[],
    cause?: FexiosFinalContext
  ) {
    super()
    this.cause = sanitizeErrorCause(cause)
    this.errors = MediaWikiApiError.normalizeErrors(errors)
    this.message = this.errors
      .map((error) => error.text)
      .filter(Boolean)
      .join('\n')
    this.code = this.isBadTokenError()
      ? 'badtoken'
      : this.errors[0]?.code || 'Unknown Error'
  }
  get firstError() {
    return this.errors[0]
  }
  isBadTokenError() {
    return (
      this.errors.some((error) => error.code === 'badtoken') ||
      ['NeedToken', 'WrongToken'].includes(this.cause?.data?.login?.result)
    )
  }
  toString() {
    return `[${this.name} ${this.code}]`
  }
  static is(data?: unknown): data is MediaWikiApiError {
    return data instanceof this
  }
  static normalizeErrors(errors: MwApiResponseError[]): MwApiResponseError[] {
    if (!Array.isArray(errors)) return []
    return errors
      .filter((e): e is RawMwApiError => typeof e === 'object' && Boolean(e?.code))
      .map((error) => {
        if (error.text) return error
        // `info` (rare) or `*` (formatversion=1) fallbacks
        const text = error.info || error['*'] || ''
        return { ...error, text }
      })
  }
}

interface ErrorDataContainer {
  data?: unknown
  response?: { data?: unknown }
  cause?: { data?: unknown; response?: { data?: unknown } }
}

/** Helper functions for WikiSaikouError and MediaWikiApiError */
export namespace WikiSaikouError {
  function extractResponseData<T = unknown>(data?: unknown): T | undefined {
    if (data == null || typeof data !== 'object') return undefined
    const obj = data as ErrorDataContainer
    if (obj.response?.data !== undefined) return obj.response.data as T
    if (obj.data !== undefined) return obj.data as T
    if (data instanceof Error && obj.cause) {
      if (obj.cause.response?.data !== undefined) {
        return obj.cause.response.data as T
      }
      if (obj.cause.data !== undefined) return obj.cause.data as T
    }
    return data as T
  }

  export function includesMediaWikiApiError(data?: unknown): boolean {
    return extractMediaWikiApiErrors(data).length > 0
  }

  export const normalizeMwApiErrors = MediaWikiApiError.normalizeErrors

  export function extractMediaWikiApiErrors(
    data?: unknown
  ): MwApiResponseError[] {
    const r = extractResponseData<MwApiResponse>(data)
    if (typeof r !== 'object' || r === null) return []

    const result: MwApiResponseError[] = []
    if (r.error) result.push(r.error)
    if (Array.isArray(r.errors)) result.push(...r.errors)
    return normalizeMwApiErrors(result)
  }

  export function isBadTokenError(data?: unknown): boolean {
    if (MediaWikiApiError.is(data)) {
      return data.isBadTokenError()
    }
    const responseData = extractResponseData<MwApiResponse>(data)
    if (['NeedToken', 'WrongToken'].includes(responseData?.login?.result)) {
      return true
    }
    const errors = extractMediaWikiApiErrors(data)
    return errors.some((error) => error.code === 'badtoken')
  }
}
