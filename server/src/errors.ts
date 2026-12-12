/** خطأ يُعاد للمستخدم برسالة عربية ورمز حالة HTTP: { error, code }. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message)
  }
}

export const badRequest = (message: string, code?: string) => new ApiError(400, message, code)
export const forbidden = (message = 'لا تملك صلاحية تنفيذ هذا الإجراء') => new ApiError(403, message, 'forbidden')
export const notFound = (message = 'العنصر غير موجود') => new ApiError(404, message, 'not_found')
export const conflict = (message: string, code?: string) => new ApiError(409, message, code)
export const unauthenticated = () => new ApiError(401, 'يلزم تسجيل الدخول', 'unauthenticated')
export const concurrency = () =>
  conflict('عدّل مستخدم آخر هذا العنصر قبلك؛ حدّث الصفحة ثم أعد المحاولة', 'concurrency')
export const badJson = () => badRequest('صيغة البيانات غير صالحة', 'bad_json')
