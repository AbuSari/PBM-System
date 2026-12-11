/** عميل الـ API: نفس الأصل (Netlify يمرّر /api إلى الخادم)، مع ترويسة الحماية من CSRF. */

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message)
  }
}

type Options = { method?: 'GET' | 'POST' | 'PUT' | 'DELETE'; body?: unknown; form?: FormData }

let onUnauthorized: (() => void) | undefined
let onMustChangePassword: (() => void) | undefined

export function setApiHandlers(handlers: { unauthorized: () => void; mustChangePassword: () => void }) {
  onUnauthorized = handlers.unauthorized
  onMustChangePassword = handlers.mustChangePassword
}

export async function api<T>(path: string, { method = 'GET', body, form }: Options = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (method !== 'GET') headers['X-PBM-CSRF'] = '1'
  let payload: BodyInit | undefined
  if (form) payload = form
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }

  let res: Response
  try {
    res = await fetch(`/api${path}`, { method, headers, body: payload, credentials: 'same-origin' })
  } catch {
    throw new ApiError(0, 'تعذّر الاتصال بالخادم. تحقق من الاتصال وحاول مرة أخرى.')
  }

  if (res.status === 204) return undefined as T
  const text = await res.text()
  let data: unknown
  try {
    data = text ? JSON.parse(text) : undefined
  } catch {
    data = undefined
  }

  if (!res.ok) {
    const err = (data ?? {}) as { error?: string; code?: string }
    const error = new ApiError(res.status, err.error ?? 'تعذّر تنفيذ الطلب، حاول مرة أخرى.', err.code)
    if (res.status === 401 && !path.startsWith('/auth/login')) onUnauthorized?.()
    if (err.code === 'must_change_password') onMustChangePassword?.()
    throw error
  }
  return data as T
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message
  return 'حدث خطأ غير متوقع.'
}
