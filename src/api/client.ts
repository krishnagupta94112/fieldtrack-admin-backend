let authToken: string | null = null;
let unauthorizedHandler: ((info: { path: string; code?: string; message: string }) => void) | null =
  null;

export function setApiToken(token: string | null): void {
  authToken = token;
}

export function getApiToken(): string | null {
  return authToken;
}

export function setUnauthorizedHandler(
  handler: ((info: { path: string; code?: string; message: string }) => void) | null
): void {
  unauthorizedHandler = handler;
}

export class ApiError extends Error {
  status: number;
  details?: unknown;
  code?: string;
  constructor(message: string, status: number, details?: unknown, code?: string) {
    super(message);
    this.status = status;
    this.details = details;
    this.code = code;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'FieldTrack');
  }
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }

  const res = await fetch(path, {
    ...options,
    credentials: 'same-origin',
    headers,
  });

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    let errMsg = `Request failed (${res.status})`;
    let details: unknown;
    let code: string | undefined;
    if (contentType.includes('application/json')) {
      try {
        const body = (await res.json()) as { error?: string; details?: unknown; code?: string };
        if (body.error) errMsg = body.error;
        details = body.details;
        code = body.code;
      } catch {
        // ignore JSON parse failure
      }
    }
    if (
      res.status === 401 &&
      !path.startsWith('/api/auth/login') &&
      !path.startsWith('/api/auth/register-company') &&
      !path.startsWith('/api/auth/me')
    ) {
      unauthorizedHandler?.({ path, code, message: errMsg });
    }
    throw new ApiError(errMsg, res.status, details, code);
  }

  if (contentType.includes('text/csv')) {
    return (await res.text()) as unknown as T;
  }

  return (await res.json()) as T;
}
