import type { AttachmentKind, ProcedureStatus, Role, VersionStatus } from './domain'

export interface AppSettings {
  orgName: string
  approvalLevels: 1 | 2
}

export interface Me {
  id: string
  name: string
  email: string
  departmentId: string | null
  departmentName: string | null
  jobTitle: string | null
  roles: Role[]
  mustChangePassword: boolean
  settings: AppSettings
}

export interface Ref {
  id: string
  name: string
}

export interface Department {
  id: string
  name: string
  codePrefix: string
  parentId: string | null
  userCount: number
  procedureCount: number
}

export interface Category {
  id: string
  name: string
  description: string | null
  procedureCount: number
}

export interface UserRow {
  id: string
  name: string
  email: string
  departmentId: string | null
  departmentName: string | null
  jobTitle: string | null
  roles: Role[]
  isActive: boolean
  mustChangePassword: boolean
  lockedUntil: string | null
  lastLoginAt: string | null
  createdAt: string
}

export interface UserOption {
  id: string
  name: string
  departmentId: string | null
}

export interface Paged<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
}

export interface ProcedureListItem {
  id: string
  code: string
  title: string
  status: ProcedureStatus
  departmentId: string
  departmentName: string
  categoryId: string | null
  categoryName: string | null
  ownerName: string
  currentVersionNo: number | null
  workingStatus: VersionStatus | null
  nextReviewAt: string | null
  updatedAt: string
}

export interface VersionSummary {
  id: string
  versionNo: number
  status: VersionStatus
  title: string
  changeSummary: string
  effectiveDate: string | null
  publishedAt: string | null
  createdByName: string
  createdAt: string
}

export interface ProcedureDetail {
  id: string
  code: string
  title: string
  status: ProcedureStatus
  department: Ref
  category: Ref | null
  owner: Ref
  reviewCycleMonths: number
  nextReviewAt: string | null
  createdAt: string
  updatedAt: string
  archivedAt: string | null
  currentVersionId: string | null
  workingVersionId: string | null
  versions: VersionSummary[]
  permissions: {
    canEdit: boolean
    canNewDraft: boolean
    canArchive: boolean
    canRestore: boolean
    canConfirmReview: boolean
  }
}

export interface Step {
  id?: string
  seq?: number
  title: string
  description: string
  responsible: string
  duration: string
  inputs: string
  outputs: string
}

export interface AttachmentInfo {
  id: string
  kind: AttachmentKind
  fileName: string
  contentType: string
  size: number
  createdAt: string
}

export interface ApprovalEntry {
  id: string
  stage: string
  decision: string
  comment: string | null
  userName: string
  createdAt: string
}

export interface VersionDetail {
  id: string
  procedureId: string
  versionNo: number
  status: VersionStatus
  title: string
  purpose: string
  scope: string
  definitions: string
  responsibilities: string
  references: string
  changeSummary: string
  effectiveDate: string | null
  createdAt: string
  updatedAt: string
  submittedAt: string | null
  publishedAt: string | null
  rowVersion: number
  createdBy: Ref
  approvedBy: Ref | null
  steps: Step[]
  attachments: AttachmentInfo[]
  approvals: ApprovalEntry[]
  procedure: {
    id: string
    code: string
    title: string
    status: ProcedureStatus
    currentVersionId: string | null
    reviewCycleMonths: number
    nextReviewAt: string | null
    department: Ref
    category: Ref | null
    owner: Ref
  }
  permissions: {
    canEdit: boolean
    canSubmit: boolean
    canDelete: boolean
    canWithdraw: boolean
    canReview: boolean
    canApprove: boolean
  }
}

export interface TaskItem {
  versionId: string
  procedureId: string
  code: string
  title: string
  versionNo: number
  status: VersionStatus
  departmentName: string
  submittedAt: string | null
  action: 'review' | 'approve'
}

export interface Dashboard {
  stats: { published: number; inProgress: number; dueForReview: number; myTasks: number }
  tasks: TaskItem[]
  myWork: { versionId: string; procedureId: string; code: string; title: string; versionNo: number; status: VersionStatus; updatedAt: string }[]
  dueForReview: { procedureId: string; code: string; title: string; nextReviewAt: string; ownerName: string; overdue: boolean }[]
  recentlyPublished: { versionId: string; procedureId: string; code: string; title: string; versionNo: number; publishedAt: string; departmentName: string }[]
}

export interface NotificationItem {
  id: string
  title: string
  body: string
  link: string | null
  readAt: string | null
  createdAt: string
}

export interface AuditEntry {
  id: number
  actorName: string | null
  action: string
  entityType: string
  entityId: string | null
  details: string | null
  ip: string | null
  createdAt: string
}
