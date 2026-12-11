using NpgsqlTypes;

namespace Pbm.Api.Data;

public class User
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public required string Name { get; set; }
    /// <summary>البريد بحروف صغيرة دائماً.</summary>
    public required string Email { get; set; }
    public string PasswordHash { get; set; } = "";
    public Guid? DepartmentId { get; set; }
    public Department? Department { get; set; }
    public string? JobTitle { get; set; }
    public bool IsActive { get; set; } = true;
    public bool MustChangePassword { get; set; }
    public int FailedLogins { get; set; }
    public DateTimeOffset? LockedUntil { get; set; }
    public DateTimeOffset? LastLoginAt { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
    public List<UserRole> Roles { get; set; } = [];
}

public class UserRole
{
    public Guid UserId { get; set; }
    public required string Role { get; set; }
}

public class Department
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public required string Name { get; set; }
    /// <summary>بادئة ترميز الإجراءات، مثل HR.</summary>
    public required string CodePrefix { get; set; }
    public Guid? ParentId { get; set; }
    public Department? Parent { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public class Category
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public required string Name { get; set; }
    public string? Description { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public class Procedure
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public required string Code { get; set; }
    public required string Title { get; set; }
    public Guid DepartmentId { get; set; }
    public Department Department { get; set; } = null!;
    public Guid? CategoryId { get; set; }
    public Category? Category { get; set; }
    public Guid OwnerId { get; set; }
    public User Owner { get; set; } = null!;
    /// <summary>draft | published | archived</summary>
    public string Status { get; set; } = ProcedureStatus.Draft;
    /// <summary>الإصدار المنشور الحالي.</summary>
    public Guid? CurrentVersionId { get; set; }
    public int ReviewCycleMonths { get; set; } = 12;
    public DateOnly? NextReviewAt { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? ArchivedAt { get; set; }
    /// <summary>رمز التزامن (عمود xmin في PostgreSQL).</summary>
    public uint RowVersion { get; set; }
    public List<ProcedureVersion> Versions { get; set; } = [];
}

public class ProcedureVersion
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid ProcedureId { get; set; }
    public Procedure Procedure { get; set; } = null!;
    public int VersionNo { get; set; }
    public required string Title { get; set; }
    public string Purpose { get; set; } = "";
    public string Scope { get; set; } = "";
    public string Definitions { get; set; } = "";
    public string Responsibilities { get; set; } = "";
    public string References { get; set; } = "";
    public string ChangeSummary { get; set; } = "";
    /// <summary>draft | in_review | pending_approval | published | superseded</summary>
    public string Status { get; set; } = VersionStatus.Draft;
    public DateOnly? EffectiveDate { get; set; }
    public Guid CreatedById { get; set; }
    public User CreatedBy { get; set; } = null!;
    public DateTimeOffset? SubmittedAt { get; set; }
    public DateTimeOffset? PublishedAt { get; set; }
    public Guid? ApprovedById { get; set; }
    public User? ApprovedBy { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
    public NpgsqlTsVector SearchVector { get; set; } = null!;
    /// <summary>رمز التزامن (عمود xmin): يمنع الكتابة فوق تعديل مستخدم آخر.</summary>
    public uint RowVersion { get; set; }
    public List<ProcedureStep> Steps { get; set; } = [];
    public List<Attachment> Attachments { get; set; } = [];
    public List<ApprovalRecord> Approvals { get; set; } = [];
}

public class ProcedureStep
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid VersionId { get; set; }
    public int Seq { get; set; }
    public required string Title { get; set; }
    public string Description { get; set; } = "";
    public string Responsible { get; set; } = "";
    public string Duration { get; set; } = "";
    public string Inputs { get; set; } = "";
    public string Outputs { get; set; } = "";
}

public class Attachment
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid VersionId { get; set; }
    /// <summary>form | template | reference</summary>
    public required string Kind { get; set; }
    public required string FileName { get; set; }
    public required string ContentType { get; set; }
    public long Size { get; set; }
    /// <summary>المحتوى مشترك بين الإصدارات المنسوخة، فلا يُكرَّر الملف.</summary>
    public Guid ContentId { get; set; }
    public AttachmentContent Content { get; set; } = null!;
    public Guid UploadedById { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public class AttachmentContent
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public required byte[] Data { get; set; }
    public required string Sha256 { get; set; }
}

public class ApprovalRecord
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid VersionId { get; set; }
    /// <summary>submit | review | approval | withdraw</summary>
    public required string Stage { get; set; }
    /// <summary>submitted | approved | rejected | withdrawn</summary>
    public required string Decision { get; set; }
    public string? Comment { get; set; }
    public Guid UserId { get; set; }
    public User User { get; set; } = null!;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public class Notification
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public required string Title { get; set; }
    public string Body { get; set; } = "";
    public string? Link { get; set; }
    public DateTimeOffset? ReadAt { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public class AuditLog
{
    public long Id { get; set; }
    public Guid? ActorId { get; set; }
    public string? ActorName { get; set; }
    public required string Action { get; set; }
    public required string EntityType { get; set; }
    public string? EntityId { get; set; }
    /// <summary>JSON.</summary>
    public string? Details { get; set; }
    public string? Ip { get; set; }
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public class Session
{
    /// <summary>SHA-256 للرمز؛ الرمز نفسه لا يُخزَّن.</summary>
    public required string Id { get; set; }
    public Guid UserId { get; set; }
    public User User { get; set; } = null!;
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset LastSeenAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset ExpiresAt { get; set; }
    public string? Ip { get; set; }
    public string? UserAgent { get; set; }
}

public class AppSetting
{
    public required string Key { get; set; }
    public required string Value { get; set; }
}

public static class ProcedureStatus
{
    public const string Draft = "draft";
    public const string Published = "published";
    public const string Archived = "archived";
}

public static class VersionStatus
{
    public const string Draft = "draft";
    public const string InReview = "in_review";
    public const string PendingApproval = "pending_approval";
    public const string Published = "published";
    public const string Superseded = "superseded";

    public static readonly string[] Working = [Draft, InReview, PendingApproval];
}

public static class Roles
{
    public const string Admin = "admin";
    public const string Quality = "quality";
    public const string Author = "author";
    public const string Reviewer = "reviewer";
    public const string Approver = "approver";
    public const string Viewer = "viewer";

    public static readonly string[] All = [Admin, Quality, Author, Reviewer, Approver, Viewer];
}
