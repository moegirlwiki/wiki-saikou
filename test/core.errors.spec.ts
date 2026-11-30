import 'dotenv/config'
import { inspect } from 'node:util'
import { describe, expect, it } from 'vitest'
import { env } from 'process'
import { MediaWikiApi, MediaWikiRestApi } from '@/node.js'
import {
  MOCK_API_ENDPOINT_URL,
  createMockServer,
} from './__mock__/mwApiServer.js'

describe('MediaWikiApi Core (errors)', () => {
  it('throwOnApiError=true maps API error bodies to MediaWikiApiError', async () => {
    const mockServer = createMockServer()

    const api = new MediaWikiApi({
      baseURL: MOCK_API_ENDPOINT_URL.href,
      fexiosConfigs: {
        headers: {
          'api-user-agent': env.API_USER_AGENT || '',
        },
        fetch: mockServer.mockFetch,
      },
      throwOnApiError: true,
    })

    await expect(api.get({ action: 'testError' })).rejects.toMatchObject({
      name: 'MediaWikiApiError',
      code: 'testerror',
    })

    await expect(
      api.get({ action: 'testError', httpError: 1 })
    ).rejects.toMatchObject({ name: 'MediaWikiApiError', code: 'testerror' })

    await expect(api.post({ action: 'testError' })).rejects.toMatchObject({
      name: 'MediaWikiApiError',
      code: 'testerror',
    })
  })

  it('redacts tokens, cookies, auth headers, User-Agent, rawRequest, and app on network errors', async () => {
    const secretToken = 'super-secret-csrf-token+\\'
    const secretLoginToken = 'super-secret-login-token+\\'
    const secretCookie = 'moegirlSSO_session=secret-session-id'
    const secretAuth = 'Bearer secret-bearer-token'
    const secretUA = 'SecretBot/1.0 (private-contact)'
    const secretApiUA = 'SecretApiBot/1.0'

    const api = new MediaWikiApi({
      baseURL: MOCK_API_ENDPOINT_URL.href,
      fexiosConfigs: {
        headers: {
          Cookie: secretCookie,
          'User-Agent': secretUA,
          'Api-User-Agent': secretApiUA,
        },
        fetch: async () => {
          throw new TypeError('fetch failed')
        },
      },
    })

    let formError: any
    try {
      const form = new FormData()
      form.append('action', 'moderation')
      form.append('token', secretToken)
      await api.post(form, {
        headers: {
          Cookie: secretCookie,
          Authorization: secretAuth,
          'User-Agent': secretUA,
          'Api-User-Agent': secretApiUA,
        },
      })
    } catch (err) {
      formError = err
    }

    expect(formError).toBeDefined()
    expect(formError.code).toBe('NETWORK_ERROR')
    expect(formError.context.request.rawRequest).toBeUndefined()
    expect(formError.context.app).toBeUndefined()
    expect((formError.context.request.body as FormData).get('token')).toBe(
      '[REDACTED]'
    )
    expect((formError.context.request.body as FormData).get('action')).toBe(
      'moderation'
    )
    expect(formError.context.request.method).toBe('post')
    expect(formError.context.request.url).toBe(MOCK_API_ENDPOINT_URL.href)
    expect(formError.context.request.headers.Cookie).toBe('[REDACTED]')
    expect(formError.context.request.headers.Authorization).toBe('[REDACTED]')
    expect(formError.context.request.headers['User-Agent']).toBe('[REDACTED]')
    expect(formError.context.request.headers['Api-User-Agent']).toBe(
      '[REDACTED]'
    )

    const inspectedForm = inspect(formError, { depth: 10 })
    expect(inspectedForm).not.toContain(secretToken)
    expect(inspectedForm).not.toContain(secretCookie)
    expect(inspectedForm).not.toContain(secretAuth)
    expect(inspectedForm).not.toContain(secretUA)
    expect(inspectedForm).not.toContain(secretApiUA)

    let plainError: any
    try {
      await api.post({
        action: 'login',
        lgtoken: secretLoginToken,
      })
    } catch (err) {
      plainError = err
    }

    expect(plainError).toBeDefined()
    expect(plainError.context.request.rawRequest).toBeUndefined()
    expect(plainError.context.app).toBeUndefined()
    expect((plainError.context.request.body as FormData).get('lgtoken')).toBe(
      '[REDACTED]'
    )
    const inspectedPlain = inspect(plainError, { depth: 10 })
    expect(inspectedPlain).not.toContain(secretLoginToken)
    expect(inspectedPlain).not.toContain(secretCookie)
    expect(inspectedPlain).not.toContain(secretUA)
  })

  it('redacts sensitive fields in MediaWikiApiError.cause while preserving API error info', async () => {
    const secretToken = 'csrf-secret-value+\\'
    const secretCookie = 'session=secret-cookie-val'
    const secretSetCookie = 'session=new-secret-cookie; HttpOnly'
    const secretUA = 'PrivateBotUA/2.0'

    const api = new MediaWikiApi({
      baseURL: MOCK_API_ENDPOINT_URL.href,
      throwOnApiError: true,
      fexiosConfigs: {
        headers: {
          Cookie: secretCookie,
          'User-Agent': secretUA,
        },
        fetch: async () =>
          new Response(
            JSON.stringify({
              error: {
                code: 'badtoken',
                info: 'Invalid CSRF token.',
              },
            }),
            {
              status: 200,
              headers: {
                'Content-Type': 'application/json',
                'Set-Cookie': secretSetCookie,
              },
            }
          ),
      },
    })

    let caught: any
    try {
      await api.post(
        {
          action: 'edit',
          title: 'Main Page',
          token: secretToken,
        },
        {
          headers: {
            Cookie: secretCookie,
            'User-Agent': secretUA,
          },
        }
      )
    } catch (err) {
      caught = err
    }

    expect(caught).toBeDefined()
    expect(caught.name).toBe('MediaWikiApiError')
    expect(caught.code).toBe('badtoken')
    expect(caught.message).toContain('Invalid CSRF token.')
    expect(caught.cause.data).toEqual({
      error: {
        code: 'badtoken',
        info: 'Invalid CSRF token.',
      },
    })
    expect(caught.cause.request.rawRequest).toBeUndefined()
    expect(caught.cause.app).toBeUndefined()
    expect(caught.cause.rawResponse.status).toBe(200)
    expect(caught.cause.rawResponse.headers.get('set-cookie')).toBe(
      '[REDACTED]'
    )
    expect((caught.cause.request.body as FormData).get('token')).toBe(
      '[REDACTED]'
    )
    expect(caught.cause.request.headers.Cookie).toBe('[REDACTED]')
    expect(caught.cause.request.headers['User-Agent']).toBe('[REDACTED]')
    expect(caught.cause.response.headers.get('set-cookie')).toBe('[REDACTED]')

    const inspected = inspect(caught, { depth: 10 })
    expect(inspected).not.toContain(secretToken)
    expect(inspected).not.toContain(secretCookie)
    expect(inspected).not.toContain(secretSetCookie)
    expect(inspected).not.toContain(secretUA)
  })

  it('redacts sensitive headers, rawRequest, and app on MediaWikiRestApi errors', async () => {
    const secretAuth = 'Bearer rest-secret-token'
    const secretCookie = 'rest_session=secret-rest-cookie'
    const secretUA = 'PrivateRestBot/1.0'

    const rest = new MediaWikiRestApi({
      baseURL: 'https://example.org/w/rest.php',
      fexiosConfigs: {
        headers: {
          Authorization: secretAuth,
          Cookie: secretCookie,
          'User-Agent': secretUA,
        },
        fetch: async () => {
          throw new TypeError('network down')
        },
      },
    })

    let restError: any
    try {
      await rest.get('/v1/page/Main_Page', {
        headers: {
          Authorization: secretAuth,
          Cookie: secretCookie,
          'User-Agent': secretUA,
        },
      })
    } catch (err) {
      restError = err
    }

    expect(restError).toBeDefined()
    expect(restError.code).toBe('NETWORK_ERROR')
    expect(restError.context.request.rawRequest).toBeUndefined()
    expect(restError.context.app).toBeUndefined()
    expect(restError.context.request.headers.Authorization).toBe('[REDACTED]')
    expect(restError.context.request.headers.Cookie).toBe('[REDACTED]')
    expect(restError.context.request.headers['User-Agent']).toBe('[REDACTED]')

    const inspected = inspect(restError, { depth: 10 })
    expect(inspected).not.toContain(secretAuth)
    expect(inspected).not.toContain(secretCookie)
    expect(inspected).not.toContain(secretUA)
  })
})
