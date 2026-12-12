// الأدوار والحالات وتسمياتها العربية (تطابق الثوابت في server/src/auth/permissions.ts).

export const ROLES = ['admin', 'quality', 'author', 'reviewer', 'approver', 'viewer'] as const
export type Role = (typeof ROLES)[number]

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'مدير النظام',
  quality: 'مسؤول الجودة',
  author: 'مالك إجراء (محرر)',
  reviewer: 'مراجع (مدير إدارة)',
  approver: 'معتمِد',
  viewer: 'موظف (قارئ)',
}

export const VERSION_STATUSES = ['draft', 'in_review', 'pending_approval', 'published', 'superseded'] as const
export type VersionStatus = (typeof VERSION_STATUSES)[number]

export const VERSION_STATUS_LABELS: Record<VersionStatus, string> = {
  draft: 'مسودة',
  in_review: 'قيد المراجعة',
  pending_approval: 'قيد الاعتماد',
  published: 'منشور',
  superseded: 'مُستبدَل',
}

export const PROCEDURE_STATUSES = ['draft', 'published', 'archived'] as const
export type ProcedureStatus = (typeof PROCEDURE_STATUSES)[number]

export const PROCEDURE_STATUS_LABELS: Record<ProcedureStatus, string> = {
  draft: 'لم يُنشر بعد',
  published: 'منشور',
  archived: 'مؤرشف',
}

export const ATTACHMENT_KINDS = ['form', 'template', 'reference'] as const
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number]

export const ATTACHMENT_KIND_LABELS: Record<AttachmentKind, string> = {
  form: 'نموذج',
  template: 'قالب',
  reference: 'مرجع',
}

export const APPROVAL_STAGE_LABELS: Record<string, string> = {
  submit: 'إرسال',
  review: 'مراجعة',
  approval: 'اعتماد',
  withdraw: 'سحب',
}

export const APPROVAL_DECISION_LABELS: Record<string, string> = {
  submitted: 'أُرسل',
  approved: 'موافقة',
  rejected: 'أُعيد للتعديل',
  withdrawn: 'سُحب للتعديل',
}

/** الحد الأقصى لحجم المرفق الواحد (يطابق MAX_ATTACHMENT_BYTES في الخادم؛ حدّ حمولة دوال Netlify). */
export const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024

export const ALLOWED_ATTACHMENT_EXTENSIONS = [
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'png', 'jpg', 'jpeg', 'txt', 'csv',
] as const

export const MIN_PASSWORD_LENGTH = 10

// ---------------- النماذج الإلكترونية ----------------

export const FORM_STATUSES = ['draft', 'in_progress', 'returned', 'approved', 'cancelled'] as const

export const FORM_STATUS_LABELS: Record<(typeof FORM_STATUSES)[number], string> = {
  draft: 'مسودة',
  in_progress: 'قيد التوقيع',
  returned: 'معاد للاستكمال',
  approved: 'معتمد',
  cancelled: 'ملغى',
}

export const FORM_EVENT_LABELS: Record<string, string> = {
  created: 'إنشاء النموذج',
  updated: 'حفظ تعديلات',
  attachment_added: 'إضافة مرفق',
  attachment_deleted: 'حذف مرفق',
  submitted: 'إرسال للتوقيع',
  approved: 'موافقة',
  returned: 'إعادة',
  completed: 'اكتمال الاعتماد',
  withdrawn: 'سحب للتعديل',
  cancelled: 'إلغاء',
}
