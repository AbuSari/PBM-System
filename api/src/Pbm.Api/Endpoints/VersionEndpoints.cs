using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Pbm.Api.Auth;
using Pbm.Api.Data;
using Pbm.Api.Infrastructure;
using Pbm.Api.Services;

namespace Pbm.Api.Endpoints;

/// <summary>محتوى الإصدار ودورة الاعتماد: مسودة ← مراجعة ← اعتماد ← منشور.</summary>
public static class VersionEndpoints
{
    public record StepInput(string? Title, string? Description, string? Responsible, string? Duration, string? Inputs, string? Outputs);
    public record UpdateVersionRequest(
        uint RowVersion, string? Title, string? Purpose, string? Scope, string? Definitions, string? Responsibilities,
        string? References, string? ChangeSummary, DateOnly? EffectiveDate, List<StepInput>? Steps);
    public record TransitionRequest(string? Comment, uint? RowVersion);
    public record DecisionRequest(string? Decision, string? Comment, uint? RowVersion);

    private const int MaxText = 20000;
    private const int MaxSteps = 100;
    private const int MaxAttachments = 30;
    private static readonly string[] AttachmentKinds = ["form", "template", "reference"];

    public static void MapVersionEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/versions").RequireAuthorization();
        g.MapGet("/{id:guid}", Get);
        g.MapPut("/{id:guid}", Update);
        g.MapDelete("/{id:guid}", Delete);
        g.MapPost("/{id:guid}/submit", Submit);
        g.MapPost("/{id:guid}/review", Review);
        g.MapPost("/{id:guid}/approve", Approve);
        g.MapPost("/{id:guid}/withdraw", Withdraw);
        g.MapPost("/{id:guid}/attachments", UploadAttachment);

        var a = app.MapGroup("/api/attachments").RequireAuthorization();
        a.MapGet("/{id:guid}", DownloadAttachment);
        a.MapDelete("/{id:guid}", DeleteAttachment);
    }

    private static string Link(ProcedureVersion v) => $"/versions/{v.Id}";

    private static async Task<ProcedureVersion> Load(PbmDbContext db, Guid id, AppUser me)
    {
        var v = await db.Versions.Include(x => x.Procedure).FirstOrDefaultAsync(x => x.Id == id);
        if (v is null || !Permissions.CanViewVersion(me, v.Procedure, v)) throw ApiException.NotFound("الإصدار غير موجود");
        return v;
    }

    /// <summary>يربط رمز التزامن الذي رآه المستخدم، فيفشل الحفظ إن تغيّر الإصدار منذ ذلك الحين.</summary>
    private static void ExpectRowVersion(PbmDbContext db, ProcedureVersion v, uint? rowVersion)
    {
        if (rowVersion is { } rv) db.Entry(v).Property(x => x.RowVersion).OriginalValue = rv;
    }

    private static void EnsureNotArchived(Procedure p)
    {
        if (p.Status == ProcedureStatus.Archived) throw ApiException.Conflict("الإجراء مؤرشف", "archived");
    }

    private static void EnsureStatus(ProcedureVersion v, string status)
    {
        if (v.Status != status) throw ApiException.Conflict("لا يمكن تنفيذ هذا الإجراء في حالة الإصدار الحالية؛ حدّث الصفحة", "invalid_state");
    }

    // ---------------- قراءة ----------------

    private static async Task<IResult> Get(Guid id, HttpContext http, PbmDbContext db, SettingsService settings)
    {
        var me = http.CurrentUser();
        var v = await db.Versions.AsNoTracking()
            .Include(x => x.Procedure).ThenInclude(p => p.Department)
            .Include(x => x.Procedure).ThenInclude(p => p.Category)
            .Include(x => x.Procedure).ThenInclude(p => p.Owner)
            .Include(x => x.CreatedBy)
            .Include(x => x.ApprovedBy)
            .Include(x => x.Steps)
            .Include(x => x.Attachments)
            .AsSplitQuery()
            .FirstOrDefaultAsync(x => x.Id == id);
        if (v is null || !Permissions.CanViewVersion(me, v.Procedure, v)) throw ApiException.NotFound("الإصدار غير موجود");
        var p = v.Procedure;
        var canSeeDrafts = Permissions.CanViewDrafts(me, p);

        var approvals = canSeeDrafts
            ? await db.Approvals.AsNoTracking().Where(a => a.VersionId == id).OrderBy(a => a.CreatedAt)
                .Select(a => new { a.Id, a.Stage, a.Decision, a.Comment, UserName = a.User.Name, a.CreatedAt }).ToListAsync()
            : [];

        var archived = p.Status == ProcedureStatus.Archived;
        var canEdit = !archived && Permissions.CanEdit(me, p);
        var levels = (await settings.GetAsync()).ApprovalLevels;
        return Results.Ok(new
        {
            v.Id, v.ProcedureId, v.VersionNo, v.Status, v.Title, v.Purpose, v.Scope, v.Definitions, v.Responsibilities,
            v.References, v.ChangeSummary, v.EffectiveDate, v.CreatedAt, v.UpdatedAt, v.SubmittedAt, v.PublishedAt, v.RowVersion,
            CreatedBy = new { v.CreatedBy.Id, v.CreatedBy.Name },
            ApprovedBy = v.ApprovedBy is null ? null : new { v.ApprovedBy.Id, v.ApprovedBy.Name },
            Steps = v.Steps.OrderBy(s => s.Seq).Select(s => new { s.Id, s.Seq, s.Title, s.Description, s.Responsible, s.Duration, s.Inputs, s.Outputs }),
            Attachments = v.Attachments.OrderBy(a => a.CreatedAt).Select(a => new { a.Id, a.Kind, a.FileName, a.ContentType, a.Size, a.CreatedAt }),
            Approvals = approvals,
            Procedure = new
            {
                p.Id, p.Code, p.Title, p.Status, p.CurrentVersionId, p.ReviewCycleMonths, p.NextReviewAt,
                Department = new { p.Department.Id, p.Department.Name },
                Category = p.Category is null ? null : new { p.Category.Id, p.Category.Name },
                Owner = new { p.Owner.Id, p.Owner.Name },
            },
            Permissions = new
            {
                CanEdit = canEdit && v.Status == VersionStatus.Draft,
                CanSubmit = canEdit && v.Status == VersionStatus.Draft,
                CanDelete = canEdit && v.Status == VersionStatus.Draft,
                CanWithdraw = canEdit && v.Status is VersionStatus.InReview or VersionStatus.PendingApproval,
                CanReview = !archived && v.Status == VersionStatus.InReview && Permissions.CanReview(me, p, v),
                CanApprove = !archived && v.Status == VersionStatus.PendingApproval && Permissions.CanApprove(me, p, v, levels),
            },
        });
    }

    // ---------------- تعديل المسودة ----------------

    private static async Task<IResult> Update(Guid id, UpdateVersionRequest req, HttpContext http, PbmDbContext db)
    {
        var me = http.CurrentUser();
        var v = await Load(db, id, me);
        var p = v.Procedure;
        EnsureNotArchived(p);
        if (!Permissions.CanEdit(me, p)) throw ApiException.Forbidden();
        EnsureStatus(v, VersionStatus.Draft);

        var steps = req.Steps ?? [];
        if (steps.Count > MaxSteps) throw ApiException.BadRequest($"الحد الأقصى {MaxSteps} خطوة", "validation");
        var newSteps = steps.Select((s, i) => new ProcedureStep
        {
            VersionId = v.Id,
            Seq = i + 1,
            Title = Validate.Required(s.Title, $"عنوان الخطوة {i + 1}", 300),
            Description = Validate.Optional(s.Description, $"وصف الخطوة {i + 1}", 5000),
            Responsible = Validate.Optional(s.Responsible, $"مسؤول الخطوة {i + 1}", 200),
            Duration = Validate.Optional(s.Duration, $"مدة الخطوة {i + 1}", 100),
            Inputs = Validate.Optional(s.Inputs, $"مدخلات الخطوة {i + 1}", 2000),
            Outputs = Validate.Optional(s.Outputs, $"مخرجات الخطوة {i + 1}", 2000),
        }).ToList();

        ExpectRowVersion(db, v, req.RowVersion);
        v.Title = Validate.Required(req.Title, "عنوان الإجراء", 200);
        v.Purpose = Validate.Optional(req.Purpose, "الغرض", MaxText);
        v.Scope = Validate.Optional(req.Scope, "النطاق", MaxText);
        v.Definitions = Validate.Optional(req.Definitions, "التعريفات", MaxText);
        v.Responsibilities = Validate.Optional(req.Responsibilities, "المسؤوليات", MaxText);
        v.References = Validate.Optional(req.References, "المراجع", MaxText);
        v.ChangeSummary = Validate.Optional(req.ChangeSummary, "ملخص التغيير", 2000);
        v.EffectiveDate = req.EffectiveDate;
        v.UpdatedAt = DateTimeOffset.UtcNow;

        // الحذف والإضافة في نفس وحدة العمل: إن فشل الحفظ (تعارض تزامن مثلاً) لا يضيع شيء.
        db.Steps.RemoveRange(await db.Steps.Where(s => s.VersionId == v.Id).ToListAsync());
        db.Steps.AddRange(newSteps);
        if (p.Status == ProcedureStatus.Draft) p.Title = v.Title; // لم يُنشر بعد: العنوان يتبع المسودة.
        p.UpdatedAt = DateTimeOffset.UtcNow;

        await db.SaveChangesAsync();
        return Results.Ok(new { v.RowVersion, v.UpdatedAt });
    }

    private static async Task<IResult> Delete(Guid id, HttpContext http, PbmDbContext db, AuditService audit)
    {
        var me = http.CurrentUser();
        var v = await Load(db, id, me);
        var p = v.Procedure;
        EnsureNotArchived(p);
        if (!Permissions.CanEdit(me, p)) throw ApiException.Forbidden();
        EnsureStatus(v, VersionStatus.Draft);

        var contentIds = await db.Attachments.Where(a => a.VersionId == id).Select(a => a.ContentId).Distinct().ToListAsync();
        var hasOthers = await db.Versions.AnyAsync(x => x.ProcedureId == p.Id && x.Id != id);
        if (hasOthers)
        {
            db.Versions.Remove(v);
            audit.Add("version.deleted", "procedure", p.Id, new { versionId = id, v.VersionNo });
        }
        else
        {
            // إجراء لم يُنشر قط وليس له إلا هذه المسودة: يُحذف بالكامل.
            db.Procedures.Remove(p);
            audit.Add("procedure.deleted", "procedure", p.Id, new { p.Code, p.Title });
        }
        await db.SaveChangesAsync();
        await DeleteOrphanContents(db, contentIds);
        return Results.Ok(new { procedureDeleted = !hasOthers });
    }

    private static Task DeleteOrphanContents(PbmDbContext db, List<Guid> contentIds) =>
        contentIds.Count == 0
            ? Task.CompletedTask
            : db.AttachmentContents
                .Where(c => contentIds.Contains(c.Id) && !db.Attachments.Any(a => a.ContentId == c.Id))
                .ExecuteDeleteAsync();

    // ---------------- دورة الاعتماد ----------------

    private static IQueryable<User> Reviewers(PbmDbContext db, Guid departmentId) =>
        db.Users.Where(u => u.DepartmentId == departmentId && u.Roles.Any(r => r.Role == Roles.Reviewer));

    private static IQueryable<User> Approvers(PbmDbContext db) =>
        db.Users.Where(u => u.Roles.Any(r => r.Role == Roles.Approver || r.Role == Roles.Quality));

    /// <summary>في وضع المستوى الواحد: المعتمِدون والجودة، ومدير الإدارة صاحبة الإجراء.</summary>
    private static IQueryable<User> SingleLevelApprovers(PbmDbContext db, Guid departmentId) =>
        db.Users.Where(u => u.Roles.Any(r => r.Role == Roles.Approver || r.Role == Roles.Quality)
            || (u.DepartmentId == departmentId && u.Roles.Any(r => r.Role == Roles.Reviewer)));

    private static IQueryable<User> AuthorSide(PbmDbContext db, ProcedureVersion v) =>
        db.Users.Where(u => u.Id == v.CreatedById || u.Id == v.Procedure.OwnerId);

    private static async Task<IResult> Submit(
        Guid id, TransitionRequest req, HttpContext http, PbmDbContext db, AuditService audit,
        NotificationService notifications, SettingsService settings)
    {
        var me = http.CurrentUser();
        var v = await Load(db, id, me);
        var p = v.Procedure;
        EnsureNotArchived(p);
        if (!Permissions.CanEdit(me, p)) throw ApiException.Forbidden();
        EnsureStatus(v, VersionStatus.Draft);

        var missing = new List<string>();
        if (string.IsNullOrWhiteSpace(v.Purpose)) missing.Add("الغرض");
        if (string.IsNullOrWhiteSpace(v.Scope)) missing.Add("النطاق");
        if (!await db.Steps.AnyAsync(s => s.VersionId == id)) missing.Add("خطوة واحدة على الأقل");
        if (v.VersionNo > 1 && string.IsNullOrWhiteSpace(v.ChangeSummary)) missing.Add("ملخص التغيير");
        if (missing.Count > 0)
            throw ApiException.BadRequest("أكمل قبل الإرسال: " + string.Join("، ", missing), "incomplete");

        ExpectRowVersion(db, v, req.RowVersion);
        var levels = (await settings.GetAsync()).ApprovalLevels;
        var now = DateTimeOffset.UtcNow;
        v.Status = levels == 1 ? VersionStatus.PendingApproval : VersionStatus.InReview;
        v.SubmittedAt = now;
        v.UpdatedAt = now;
        db.Approvals.Add(new ApprovalRecord
        {
            VersionId = id, Stage = "submit", Decision = "submitted", UserId = me.Id,
            Comment = Validate.Optional(req.Comment, "الملاحظة", 2000),
        });
        audit.Add("version.submitted", "procedure", p.Id, new { versionId = id, v.VersionNo, v.Status });

        if (v.Status == VersionStatus.InReview)
        {
            var reviewers = Reviewers(db, p.DepartmentId);
            // إن لم يوجد مراجع في الإدارة يُبلَّغ مسؤولو الجودة.
            if (!await reviewers.AnyAsync(u => u.IsActive && u.Id != me.Id))
                reviewers = db.Users.Where(u => u.Roles.Any(r => r.Role == Roles.Quality));
            await notifications.NotifyAsync(reviewers, me.Id, $"إجراء بانتظار مراجعتك: {p.Code}",
                $"أرسل {me.Name} الإصدار {v.VersionNo} من «{v.Title}» للمراجعة.", Link(v));
        }
        else
        {
            await notifications.NotifyAsync(SingleLevelApprovers(db, p.DepartmentId), me.Id, $"إجراء بانتظار اعتمادك: {p.Code}",
                $"أرسل {me.Name} الإصدار {v.VersionNo} من «{v.Title}» للاعتماد.", Link(v));
        }

        await db.SaveChangesAsync();
        notifications.DispatchEmails();
        return Results.Ok(new { v.Status });
    }

    private static (bool approve, string? comment) ParseDecision(DecisionRequest req)
    {
        var comment = Validate.Optional(req.Comment, "الملاحظة", 2000);
        return req.Decision switch
        {
            "approve" => (true, comment.Length > 0 ? comment : null),
            "reject" when comment.Length == 0 => throw ApiException.BadRequest("اكتب سبب الإرجاع ليعرف المحرر ما يلزم تعديله", "comment_required"),
            "reject" => (false, comment),
            _ => throw ApiException.BadRequest("القرار غير معروف", "validation"),
        };
    }

    private static async Task<IResult> Review(
        Guid id, DecisionRequest req, HttpContext http, PbmDbContext db, AuditService audit, NotificationService notifications)
    {
        var me = http.CurrentUser();
        var v = await Load(db, id, me);
        var p = v.Procedure;
        EnsureNotArchived(p);
        EnsureStatus(v, VersionStatus.InReview);
        if (!Permissions.CanReview(me, p, v))
            throw ApiException.Forbidden(v.CreatedById == me.Id ? "لا يمكنك مراجعة إصدار أعددته بنفسك" : "لا تملك صلاحية المراجعة");
        if (req.RowVersion is null) throw ApiException.BadRequest("رمز الإصدار مطلوب", "validation");
        var (approve, comment) = ParseDecision(req);

        ExpectRowVersion(db, v, req.RowVersion);
        v.Status = approve ? VersionStatus.PendingApproval : VersionStatus.Draft;
        v.UpdatedAt = DateTimeOffset.UtcNow;
        db.Approvals.Add(new ApprovalRecord
        {
            VersionId = id, Stage = "review", Decision = approve ? "approved" : "rejected", Comment = comment, UserId = me.Id,
        });
        audit.Add(approve ? "version.reviewed" : "version.review_rejected", "procedure", p.Id, new { versionId = id, v.VersionNo });

        if (approve)
            await notifications.NotifyAsync(Approvers(db), me.Id, $"إجراء بانتظار اعتمادك: {p.Code}",
                $"راجع {me.Name} الإصدار {v.VersionNo} من «{v.Title}» وأحاله للاعتماد.", Link(v));
        else
            await notifications.NotifyAsync(AuthorSide(db, v), me.Id, $"أُعيد الإجراء للتعديل: {p.Code}",
                $"أعاد {me.Name} الإصدار {v.VersionNo} من «{v.Title}» للتعديل: {comment}", Link(v));

        await db.SaveChangesAsync();
        notifications.DispatchEmails();
        return Results.Ok(new { v.Status });
    }

    private static async Task<IResult> Approve(
        Guid id, DecisionRequest req, HttpContext http, PbmDbContext db, AuditService audit, NotificationService notifications,
        SettingsService settings)
    {
        var me = http.CurrentUser();
        var v = await Load(db, id, me);
        var p = v.Procedure;
        EnsureNotArchived(p);
        EnsureStatus(v, VersionStatus.PendingApproval);
        var levels = (await settings.GetAsync()).ApprovalLevels;
        if (!Permissions.CanApprove(me, p, v, levels))
            throw ApiException.Forbidden(v.CreatedById == me.Id ? "لا يمكنك اعتماد إصدار أعددته بنفسك" : "لا تملك صلاحية الاعتماد");
        if (req.RowVersion is null) throw ApiException.BadRequest("رمز الإصدار مطلوب", "validation");
        var (approve, comment) = ParseDecision(req);

        ExpectRowVersion(db, v, req.RowVersion);
        var now = DateTimeOffset.UtcNow;
        db.Approvals.Add(new ApprovalRecord
        {
            VersionId = id, Stage = "approval", Decision = approve ? "approved" : "rejected", Comment = comment, UserId = me.Id,
        });

        if (!approve)
        {
            v.Status = VersionStatus.Draft;
            v.UpdatedAt = now;
            audit.Add("version.approval_rejected", "procedure", p.Id, new { versionId = id, v.VersionNo });
            await notifications.NotifyAsync(AuthorSide(db, v), me.Id, $"أُعيد الإجراء للتعديل: {p.Code}",
                $"أعاد {me.Name} الإصدار {v.VersionNo} من «{v.Title}» للتعديل: {comment}", Link(v));
        }
        else
        {
            // نشر: الإصدار المنشور السابق يصبح مُستبدَلاً.
            if (p.CurrentVersionId is { } previousId)
            {
                var previous = await db.Versions.FirstOrDefaultAsync(x => x.Id == previousId);
                if (previous is not null)
                {
                    previous.Status = VersionStatus.Superseded;
                    previous.UpdatedAt = now;
                }
            }
            var today = DateOnly.FromDateTime(DateTime.UtcNow);
            v.Status = VersionStatus.Published;
            v.PublishedAt = now;
            v.ApprovedById = me.Id;
            v.EffectiveDate ??= today;
            v.UpdatedAt = now;
            p.Status = ProcedureStatus.Published;
            p.CurrentVersionId = v.Id;
            p.Title = v.Title;
            p.NextReviewAt = v.EffectiveDate.Value.AddMonths(p.ReviewCycleMonths);
            p.UpdatedAt = now;
            audit.Add("version.published", "procedure", p.Id, new { versionId = id, v.VersionNo, p.Code });
            await notifications.NotifyAsync(AuthorSide(db, v), me.Id, $"اعتُمد الإجراء ونُشر: {p.Code}",
                $"اعتمد {me.Name} الإصدار {v.VersionNo} من «{v.Title}» وأصبح نافذاً.", Link(v));
        }

        await db.SaveChangesAsync();
        notifications.DispatchEmails();
        return Results.Ok(new { v.Status });
    }

    private static async Task<IResult> Withdraw(Guid id, TransitionRequest req, HttpContext http, PbmDbContext db, AuditService audit)
    {
        var me = http.CurrentUser();
        var v = await Load(db, id, me);
        var p = v.Procedure;
        EnsureNotArchived(p);
        if (!Permissions.CanEdit(me, p)) throw ApiException.Forbidden();
        if (v.Status is not (VersionStatus.InReview or VersionStatus.PendingApproval))
            throw ApiException.Conflict("لا يمكن سحب إصدار ليس قيد المراجعة أو الاعتماد", "invalid_state");

        ExpectRowVersion(db, v, req.RowVersion);
        v.Status = VersionStatus.Draft;
        v.UpdatedAt = DateTimeOffset.UtcNow;
        db.Approvals.Add(new ApprovalRecord
        {
            VersionId = id, Stage = "withdraw", Decision = "withdrawn", UserId = me.Id,
            Comment = Validate.Optional(req.Comment, "الملاحظة", 2000),
        });
        audit.Add("version.withdrawn", "procedure", p.Id, new { versionId = id, v.VersionNo });
        await db.SaveChangesAsync();
        return Results.Ok(new { v.Status });
    }

    // ---------------- المرفقات ----------------

    private static async Task<IResult> UploadAttachment(
        Guid id, HttpContext http, PbmDbContext db, AuditService audit, IOptions<AppOptions> options)
    {
        var me = http.CurrentUser();
        var v = await Load(db, id, me);
        var p = v.Procedure;
        EnsureNotArchived(p);
        if (!Permissions.CanEdit(me, p)) throw ApiException.Forbidden();
        EnsureStatus(v, VersionStatus.Draft);
        if (await db.Attachments.CountAsync(a => a.VersionId == id) >= MaxAttachments)
            throw ApiException.BadRequest($"الحد الأقصى {MaxAttachments} مرفقاً للإصدار", "validation");

        if (!http.Request.HasFormContentType) throw ApiException.BadRequest("أرسل الملف بصيغة multipart/form-data", "validation");
        var form = await http.Request.ReadFormAsync();
        var file = form.Files.GetFile("file") ?? throw ApiException.BadRequest("لم يُرفق ملف", "validation");
        var kind = form["kind"].ToString();
        if (!AttachmentKinds.Contains(kind)) throw ApiException.BadRequest("نوع المرفق غير معروف", "validation");
        var max = options.Value.MaxAttachmentBytes;
        if (file.Length > max)
            throw ApiException.BadRequest($"حجم الملف يتجاوز الحد المسموح ({max / 1024 / 1024} ميجابايت)", "file_size");

        var fileName = FileValidator.SafeFileName(file.FileName);
        if (fileName.Length == 0 || FileValidator.Extension(fileName).Length == 0)
            throw ApiException.BadRequest("اسم الملف غير صالح", "validation");
        using var ms = new MemoryStream((int)file.Length);
        await file.CopyToAsync(ms);
        var data = ms.ToArray();
        var contentType = FileValidator.Validate(fileName, data, max);

        var content = new AttachmentContent { Data = data, Sha256 = Convert.ToHexStringLower(SHA256.HashData(data)) };
        var attachment = new Attachment
        {
            VersionId = id, Kind = kind, FileName = fileName, ContentType = contentType, Size = data.Length,
            Content = content, UploadedById = me.Id,
        };
        db.Attachments.Add(attachment);
        v.UpdatedAt = DateTimeOffset.UtcNow; // يغيّر رمز التزامن: المعتمِد يرى المحتوى الذي سيعتمده.
        audit.Add("attachment.added", "procedure", p.Id, new { versionId = id, attachmentId = attachment.Id, fileName, size = data.Length });
        await db.SaveChangesAsync();
        return Results.Ok(new
        {
            attachment.Id, attachment.Kind, attachment.FileName, attachment.ContentType, attachment.Size, attachment.CreatedAt,
            v.RowVersion,
        });
    }

    private static async Task<IResult> DownloadAttachment(Guid id, HttpContext http, PbmDbContext db)
    {
        var me = http.CurrentUser();
        var a = await db.Attachments.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id) ?? throw ApiException.NotFound("المرفق غير موجود");
        var v = await db.Versions.AsNoTracking().Include(x => x.Procedure).FirstAsync(x => x.Id == a.VersionId);
        if (!Permissions.CanViewVersion(me, v.Procedure, v)) throw ApiException.NotFound("المرفق غير موجود");
        var data = await db.AttachmentContents.Where(c => c.Id == a.ContentId).Select(c => c.Data).FirstAsync();
        http.Response.Headers.CacheControl = "private, no-store";
        return Results.File(data, a.ContentType, a.FileName);
    }

    private static async Task<IResult> DeleteAttachment(Guid id, HttpContext http, PbmDbContext db, AuditService audit)
    {
        var me = http.CurrentUser();
        var a = await db.Attachments.FirstOrDefaultAsync(x => x.Id == id) ?? throw ApiException.NotFound("المرفق غير موجود");
        var v = await Load(db, a.VersionId, me);
        var p = v.Procedure;
        EnsureNotArchived(p);
        if (!Permissions.CanEdit(me, p)) throw ApiException.Forbidden();
        EnsureStatus(v, VersionStatus.Draft);

        db.Attachments.Remove(a);
        v.UpdatedAt = DateTimeOffset.UtcNow;
        audit.Add("attachment.deleted", "procedure", p.Id, new { versionId = v.Id, attachmentId = id, a.FileName });
        await db.SaveChangesAsync();
        await DeleteOrphanContents(db, [a.ContentId]);
        return Results.Ok(new { v.RowVersion });
    }
}
