import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { server } from '@/mocks/server';
import { apiClient, ApiError, configureApiAuth } from './apiClient';

describe('apiClient', () => {
  it('sends X-Client-Type: web on auth endpoints and parses standard errors', async () => {
    let seenClientType: string | null = null;
    server.use(
      http.post('*/api/v1/auth/login', ({ request }) => {
        seenClientType = request.headers.get('X-Client-Type');
        return HttpResponse.json(
          {
            error: {
              code: 'invalid_credentials',
              message: 'Bad password',
              details: { attempt: 1 },
              request_id: 'req_123',
            },
          },
          { status: 401 }
        );
      })
    );

    await expect(
      apiClient.post('/auth/login', { email: 'a@b.com', password: 'wrong' }, { skipAuth: true })
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 401,
      code: 'invalid_credentials',
      message: 'Bad password',
      requestId: 'req_123',
    });

    expect(seenClientType).toBe('web');
  });

  it('deduplicates concurrent 401s into a single refresh call', async () => {
    let accessToken = 'expired_tok';
    let refreshCount = 0;

    configureApiAuth({
      getAccessToken: () => accessToken,
      onRefresh: async () => {
        refreshCount += 1;
        await new Promise((r) => setTimeout(r, 15));
        accessToken = 'fresh_tok';
        return accessToken;
      },
      onUnauthorized: vi.fn(),
    });

    server.use(
      http.get('*/api/v1/me', ({ request }) => {
        if (request.headers.get('Authorization') !== 'Bearer fresh_tok') {
          return HttpResponse.json(
            { error: { code: 'unauthorized', message: 'Expired' } },
            { status: 401 }
          );
        }
        return HttpResponse.json({ id: '1', name: 'Vikram' });
      })
    );

    const [a, b] = await Promise.all([
      apiClient.get<{ id: string }>('/me'),
      apiClient.get<{ id: string }>('/me'),
    ]);

    expect(a.id).toBe('1');
    expect(b.id).toBe('1');
    expect(refreshCount).toBe(1);
  });

  it('invokes onUnauthorized when refresh fails', async () => {
    const onUnauthorized = vi.fn();
    configureApiAuth({
      getAccessToken: () => 'bad',
      onRefresh: () => Promise.resolve(null),
      onUnauthorized,
    });

    server.use(
      http.get('*/api/v1/me', () =>
        HttpResponse.json({ error: { code: 'unauthorized', message: 'Expired' } }, { status: 401 })
      )
    );

    await expect(apiClient.get('/me')).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });
});
