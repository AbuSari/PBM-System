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
  formTasks: FormTaskItem[]
  myForms: MyFormItem[]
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

// ---------------- النماذج الإلكترونية ----------------

export interface Product {
  id: string
  code: string | null
  name: string
  description: string
  departmentId: string | null
  departmentName: string | null
  isActive: boolean
  recordCount: number
  createdAt: string
  updatedAt: string
}

export type FormStatus = 'draft' | 'in_progress' | 'returned' | 'approved' | 'cancelled'

export interface FormTableColumn {
  key: string
  label: string
  type: 'text' | 'textarea' | 'date' | 'choice'
  options?: string[]
  required?: boolean
  requiredWhen?: { column: string; value: string }
}

interface FieldBase {
  key: string
  label: string
  hint?: string
}

export interface FormValueField extends FieldBase {
  type: 'text' | 'textarea' | 'date' | 'choice'
  options?: string[]
  required?: boolean
  half?: boolean
}

export interface FormTableField extends FieldBase {
  type: 'table'
  columns: FormTableColumn[]
  fixedRows?: string[]
  rowHeader?: string
  required?: boolean
  note?: string
}

export interface FormSignoffField extends FieldBase {
  type: 'signoff'
  stage: string
}

export interface FormTallyField extends FieldBase {
  type: 'tally'
  table: string
  column: string
}

export type FormFieldDef = FormValueField | FormTableField | FormSignoffField | FormTallyField

export interface FormSectionDef {
  key: string
  title: string
  note?: string
  warning?: string
  fields: FormFieldDef[]
}

export interface FormStageDef {
  key: string
  label: string
  role: string
  approveLabel: string
  returnLabel: string
  commentLabel: string
}

export interface FormTemplate {
  key: string
  version: number
  prefix: string
  title: string
  purpose: string
  reference: string
  owner: string
  preparer: { label: string; role: string }
  stages: FormStageDef[]
  sections: FormSectionDef[]
}

export type FormRow = Record<string, string>
export type FormValues = Record<string, string | FormRow[]>

export interface FormSignoff {
  seq: number
  stageKey: string
  assignee: { id: string; name: string; jobTitle: string | null; isActive: boolean }
  decision: 'submitted' | 'approved' | 'returned' | null
  comment: string | null
  approvalRef: string | null
  signerName: string | null
  signerTitle: string | null
  decidedAt: string | null
}

export interface FormEvent {
  id: string
  action: string
  stageKey: string | null
  comment: string | null
  approvalRef: string | null
  userName: string
  createdAt: string
}

export interface FormAttachment {
  id: string
  fileName: string
  contentType: string
  size: number
  createdAt: string
}

export interface FormDetail {
  id: string
  refNo: string
  status: FormStatus
  currentSeq: number | null
  template: FormTemplate
  product: { id: string; code: string | null; name: string; isActive: boolean }
  department: Ref
  procedure: { id: string; code: string; title: string } | null
  createdBy: Ref
  creatorDepartment: Ref | null
  data: FormValues
  createdAt: string
  updatedAt: string
  submittedAt: string | null
  completedAt: string | null
  rowVersion: number
  signoffs: FormSignoff[]
  events: FormEvent[]
  attachments: FormAttachment[]
  lastReturn: FormEvent | null
  permissions: {
    canEdit: boolean
    canSubmit: boolean
    canWithdraw: boolean
    canDecide: boolean
    canCancel: boolean
    canDelete: boolean
  }
}

export interface FormListItem {
  id: string
  refNo: string
  templateKey: string
  templateTitle: string
  status: FormStatus
  productName: string
  departmentName: string
  createdByName: string
  currentStage: string | null
  currentAssigneeName: string | null
  createdAt: string
  updatedAt: string
  submittedAt: string | null
  completedAt: string | null
}

export interface AssigneeOption {
  id: string
  name: string
  jobTitle: string | null
  departmentName: string | null
}

export interface FormTaskItem {
  id: string
  refNo: string
  templateKey: string
  templateTitle: string
  stage: string
  productName: string
  departmentName: string
  createdByName: string
  updatedAt: string
}

export interface MyFormItem {
  id: string
  refNo: string
  templateKey: string
  templateTitle: string
  status: FormStatus
  productName: string
  updatedAt: string
}
