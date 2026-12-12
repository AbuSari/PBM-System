/** الأدوار والحالات وقواعد الصلاحيات (الدور + نطاق الإدارة) كما في وثيقة التصميم، القسم 3. */

export const Roles = {
  Admin: 'admin',
  Quality: 'quality',
  Author: 'author',
  Reviewer: 'reviewer',
  Approver: 'approver',
  Viewer: 'viewer',
} as const
export const ALL_ROLES: string[] = Object.values(Roles)

export const ProcedureStatus = { Draft: 'draft', Published: 'published', Archived: 'archived' } as const

export const VersionStatus = {
  Draft: 'draft',
  InReview: 'in_review',
  PendingApproval: 'pending_approval',
  Published: 'published',
  Superseded: 'superseded',
} as const
export const WORKING_STATUSES: string[] = [VersionStatus.Draft, VersionStatus.InReview, VersionStatus.PendingApproval]

/** المستخدم الحالي كما تبنيه طبقة المصادقة من الجلسة. */
export class AppUser {
  constructor(
    readonly id: string,
    readonly name: string,
    readonly email: string,
    readonly departmentId: string | null,
    readonly roles: ReadonlySet<string>,
    readonly mustChangePassword: boolean,
  ) {}

  has(role: string) {
    return this.roles.has(role)
  }
  get isAdmin() {
    return this.has(Roles.Admin)
  }
  get isQuality() {
    return this.has(Roles.Quality)
  }
  /** يرى كل الإجراءات بما فيها المسودات. */
  get seesAll() {
    return this.isAdmin || this.isQuality || this.has(Roles.Approver)
  }
}

export interface ProcedureScope {
  ownerId: string
  departmentId: string
  status: string
}

export interface VersionScope {
  status: string
  createdById: string
}

const inDept = (u: AppUser, deptId: string) => u.departmentId === deptId

/** رؤية المسودات والإصدارات قيد الاعتماد. */
export const canViewDrafts = (u: AppUser, p: ProcedureScope) =>
  u.seesAll || p.ownerId === u.id || (inDept(u, p.departmentId) && (u.has(Roles.Author) || u.has(Roles.Reviewer)))

export function canViewProcedure(u: AppUser, p: ProcedureScope): boolean {
  if (p.status === ProcedureStatus.Published) return true
  if (p.status === ProcedureStatus.Archived) return u.isAdmin || u.isQuality || canViewDrafts(u, p)
  return canViewDrafts(u, p)
}

export const canViewVersion = (u: AppUser, p: ProcedureScope, v: VersionScope) =>
  canViewProcedure(u, p) &&
  (v.status === VersionStatus.Published || v.status === VersionStatus.Superseded || canViewDrafts(u, p))

export const canCreateIn = (u: AppUser, departmentId: string) =>
  u.isAdmin || u.isQuality || (u.has(Roles.Author) && inDept(u, departmentId))

/** تعديل بيانات الإجراء ومسوداته. */
export const canEdit = (u: AppUser, p: ProcedureScope) =>
  p.status !== ProcedureStatus.Archived &&
  (u.isAdmin || u.isQuality || p.ownerId === u.id || (u.has(Roles.Author) && inDept(u, p.departmentId)))

/** المراجعة (المستوى الأول): مراجع الإدارة أو الجودة. لا يراجع أحد إصداراً كتبه بنفسه (عدا مدير النظام). */
export const canReview = (u: AppUser, p: ProcedureScope, v: VersionScope) =>
  (u.isAdmin || u.isQuality || (u.has(Roles.Reviewer) && inDept(u, p.departmentId))) &&
  (u.isAdmin || v.createdById !== u.id)

/**
 * الاعتماد النهائي: المعتمِد أو الجودة. في وضع المستوى الواحد يعتمد مدير الإدارة (المراجع) إجراءات إدارته أيضاً.
 * لا يعتمد أحد إصداراً كتبه بنفسه (عدا مدير النظام).
 */
export const canApprove = (u: AppUser, p: ProcedureScope, v: VersionScope, approvalLevels: number) =>
  (u.isAdmin ||
    u.isQuality ||
    u.has(Roles.Approver) ||
    (approvalLevels === 1 && u.has(Roles.Reviewer) && inDept(u, p.departmentId))) &&
  (u.isAdmin || v.createdById !== u.id)

export const canArchive = (u: AppUser) => u.isAdmin || u.isQuality
export const canManageCategories = (u: AppUser) => u.isAdmin || u.isQuality
