import type { ErrorBody, ErrorResponse } from '@/api';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: ErrorBody['details'];
  readonly requestId?: string;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: ErrorBody['details'],
    requestId?: string
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

const DEFAULT_API_BASE = 'http://localhost:8000/api/v1';

export function getApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL;
  return (configured && configured.trim().length > 0 ? configured : DEFAULT_API_BASE).replace(
    /\/+$/,
    ''
  );
}

type TokenGetter = () => string | null;
type RefreshHandler = () => Promise<string | null>;
type UnauthorizedHandler = () => void;

let getAccessToken: TokenGetter = () => null;
let refreshHandler: RefreshHandler | null = null;
let onUnauthorized: UnauthorizedHandler = () => undefined;
let inFlightRefresh: Promise<string | null> | null = null;

export function configureApiAuth(options: {
  getAccessToken: TokenGetter;
  onRefresh: RefreshHandler;
  onUnauthorized: UnauthorizedHandler;
}): void {
  getAccessToken = options.getAccessToken;
  refreshHandler = options.onRefresh;
  onUnauthorized = options.onUnauthorized;
}

export async function runSingleFlightRefresh(
  fallbackHandler?: RefreshHandler
): Promise<string | null> {
  const handler = refreshHandler ?? fallbackHandler;
  if (!handler) return null;
  if (!inFlightRefresh) {
    inFlightRefresh = handler().finally(() => {
      inFlightRefresh = null;
    });
  }
  return inFlightRefresh;
}

const AUTH_PATHS_NO_RETRY = new Set([
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/forgot-password',
  '/auth/reset-password',
]);

function isAuthEndpoint(path: string): boolean {
  return path.startsWith('/auth/');
}

async function parseErrorResponse(res: Response): Promise<ApiError> {
  let code = res.status === 401 ? 'unauthorized' : 'request_failed';
  let message = res.statusText || 'Request failed';
  let details: ErrorBody['details'] | undefined;
  let requestId: string | undefined;

  try {
    const json = (await res.json()) as Partial<ErrorResponse> & { detail?: unknown };
    if (json && json.error && typeof json.error === 'object') {
      code = json.error.code || code;
      message = json.error.message || message;
      details = json.error.details;
      requestId = json.error.request_id;
    } else if (typeof json?.detail === 'string') {
      message = json.detail;
    }
  } catch {
    // Non-JSON error body
  }

  return new ApiError(res.status, code, message, details, requestId);
}

export interface ApiRequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  idempotencyKey?: string;
  skipAuth?: boolean;
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const { body, idempotencyKey, skipAuth = false, headers: customHeaders, ...init } = options;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${getApiBaseUrl()}${normalizedPath}`;

  const execute = async (overrideToken?: string | null): Promise<Response> => {
    const headers = new Headers(customHeaders);
    if (body !== undefined && !(body instanceof FormData) && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (isAuthEndpoint(normalizedPath)) {
      headers.set('X-Client-Type', 'web');
    }
    if (idempotencyKey) {
      headers.set('Idempotency-Key', idempotencyKey);
    }

    const token = overrideToken !== undefined ? overrideToken : getAccessToken();
    if (!skipAuth && token) {
      headers.set('Authorization', `Bearer ${token}`);
    }

    return fetch(url, {
      ...init,
      headers,
      credentials: isAuthEndpoint(normalizedPath) ? 'include' : (init.credentials ?? 'same-origin'),
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
    });
  };

  let res: Response;
  try {
    res = await execute();
  } catch {
    throw new ApiError(0, 'network_error', 'Unable to reach server. Check your connection.');
  }

  if (res.status === 401 && !skipAuth && !AUTH_PATHS_NO_RETRY.has(normalizedPath)) {
    const refreshedToken = await runSingleFlightRefresh();
    if (refreshedToken) {
      try {
        res = await execute(refreshedToken);
      } catch {
        throw new ApiError(0, 'network_error', 'Unable to reach server. Check your connection.');
      }
    } else {
      onUnauthorized();
      throw await parseErrorResponse(res);
    }
  }

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const text = await res.text();
  if (!text) {
    return undefined as T;
  }
  return JSON.parse(text) as T;
}

export async function apiRequestBlob(
  path: string,
  options: Omit<ApiRequestOptions, 'body'> = {}
): Promise<{ blob: Blob; filename: string | null }> {
  const { idempotencyKey, skipAuth = false, headers: customHeaders, ...init } = options;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${getApiBaseUrl()}${normalizedPath}`;

  const execute = async (overrideToken?: string | null): Promise<Response> => {
    const headers = new Headers(customHeaders);
    if (idempotencyKey) {
      headers.set('Idempotency-Key', idempotencyKey);
    }
    const token = overrideToken !== undefined ? overrideToken : getAccessToken();
    if (!skipAuth && token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    return fetch(url, {
      ...init,
      method: init.method ?? 'GET',
      headers,
      credentials: init.credentials ?? 'same-origin',
    });
  };

  let res: Response;
  try {
    res = await execute();
  } catch {
    throw new ApiError(0, 'network_error', 'Unable to reach server. Check your connection.');
  }

  if (res.status === 401 && !skipAuth && !AUTH_PATHS_NO_RETRY.has(normalizedPath)) {
    const refreshedToken = await runSingleFlightRefresh();
    if (refreshedToken) {
      try {
        res = await execute(refreshedToken);
      } catch {
        throw new ApiError(0, 'network_error', 'Unable to reach server. Check your connection.');
      }
    } else {
      onUnauthorized();
      throw await parseErrorResponse(res);
    }
  }

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  const disposition = res.headers.get('Content-Disposition');
  let filename: string | null = null;
  if (disposition) {
    const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
    const plainMatch = disposition.match(/filename="?([^";]+)"?/i);
    if (utf8Match?.[1]) {
      try {
        filename = decodeURIComponent(utf8Match[1].trim());
      } catch {
        filename = utf8Match[1].trim();
      }
    } else if (plainMatch?.[1]) {
      filename = plainMatch[1].trim();
    }
  }

  const blob = await res.blob();
  return { blob, filename };
}

export const apiClient = {
  get: <T>(path: string, options?: ApiRequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'GET' }),
  getBlob: (path: string, options?: Omit<ApiRequestOptions, 'body'>) =>
    apiRequestBlob(path, { ...options, method: 'GET' }),
  post: <T>(path: string, body?: unknown, options?: ApiRequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'POST', body }),
  put: <T>(path: string, body?: unknown, options?: ApiRequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'PUT', body }),
  patch: <T>(path: string, body?: unknown, options?: ApiRequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'PATCH', body }),
  delete: <T>(path: string, options?: ApiRequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'DELETE' }),
};
