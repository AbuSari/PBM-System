using Microsoft.EntityFrameworkCore;
using Npgsql;
using Pbm.Api.Auth;
using Pbm.Api.Data;
using Pbm.Api.Infrastructure;

namespace Pbm.Api.Endpoints;

public static class ProcedureEndpoints
{
    public record CreateProcedureRequest(string? Title, Guid DepartmentId, Guid? CategoryId, Guid? OwnerId, int? ReviewCycleMonths);
    public record UpdateProcedureRequest(Guid? CategoryId, Guid OwnerId, int ReviewCycleMonths);

    public record ProcedureListItem(
        Guid Id, string Code, string Title, string Status, Guid DepartmentId, string DepartmentName,
        Guid? CategoryId, string? CategoryName, string OwnerName, int? CurrentVersionNo, string? WorkingStatus,
        DateOnly? NextReviewAt, DateTimeOffset UpdatedAt);

    public record VersionSummary(
        Guid Id, int VersionNo, string Status, string Title, string ChangeSummary, DateOnly? EffectiveDate,
        DateTimeOffset? PublishedAt, string CreatedByName, DateTimeOffset CreatedAt);

    public static void MapProcedureEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/procedures").RequireAuthorization();
        g.MapGet("/", List);
        g.MapPost("/", Create);
        g.MapGet("/{id:guid}", Get);
        g.MapPut("/{id:guid}", Update);
        g.MapPost("/{id:guid}/drafts", NewDraft);
        g.MapPost("/{id:guid}/archive", Archive);
        g.MapPost("/{id:guid}/restore", Restore);
        g.MapPost("/{id:guid}/confirm-review", ConfirmReview);
    }

    /// <summary>الإجراءات التي يحق للمستخدم رؤيتها (المنشور للجميع، والمسودات حسب الدور والإدارة).</summary>
    public static IQueryable<Procedure> Visible(IQueryable<Procedure> q, AppUser me)
    {
        if (me.SeesAll) return q;
        var dept = me.DepartmentId;
        var deptScoped = dept != null && (me.Has(Roles.Author) || me.Has(Roles.Reviewer));
        return q.Where(p => p.Status == ProcedureStatus.Published || p.OwnerId == me.Id || (deptScoped && p.DepartmentId == dept));
    }

    private static string EscapeLike(string s) => s.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_");

    private static async Task<IResult> List(
        HttpContext http, PbmDbContext db, string? q, Guid? departmentId, Guid? categoryId, string? status,
        bool mine = false, int page = 1, int pageSize = 20)
    {
        var me = http.CurrentUser();
        page = Math.Max(1, page);
        pageSize = Math.Clamp(pageSize, 1, 100);

        var query = Visible(db.Procedures.AsNoTracking(), me);
        query = status switch
        {
            ProcedureStatus.Archived => query.Where(p => p.Status == ProcedureStatus.Archived),
            ProcedureStatus.Published => query.Where(p => p.Status == ProcedureStatus.Published),
            ProcedureStatus.Draft => query.Where(p => p.Status == ProcedureStatus.Draft),
            _ => query.Where(p => p.Status != ProcedureStatus.Archived),
        };
        if (departmentId is { } d) query = query.Where(p => p.DepartmentId == d);
        if (categoryId is { } c) query = query.Where(p => p.CategoryId == c);
        if (mine) query = query.Where(p => p.OwnerId == me.Id);

        var term = q?.Trim() ?? "";
        if (term.Length > 200) term = term[..200];
        if (term.Length > 0)
        {
            var like = $"%{EscapeLike(term)}%";
            query = query.Where(p =>
                EF.Functions.ILike(p.Title, like, "\\") ||
                EF.Functions.ILike(p.Code, like, "\\") ||
                p.Versions.Any(v => v.Id == p.CurrentVersionId && (
                    v.SearchVector.Matches(EF.Functions.PlainToTsQuery("simple", term)) ||
                    v.Steps.Any(s => EF.Functions.ILike(s.Title, like, "\\") || EF.Functions.ILike(s.Description, like, "\\")))));
        }

        var total = await query.CountAsync();
        var rows = await query.OrderBy(p => p.Code).Skip((page - 1) * pageSize).Take(pageSize)
            .Select(p => new
            {
                p.Id, p.Code, p.Title, p.Status, p.DepartmentId, DepartmentName = p.Department.Name,
                p.CategoryId, CategoryName = p.Category != null ? p.Category.Name : null, p.OwnerId, OwnerName = p.Owner.Name,
                CurrentVersionNo = p.Versions.Where(v => v.Id == p.CurrentVersionId).Select(v => (int?)v.VersionNo).FirstOrDefault(),
                WorkingStatus = p.Versions.Where(v => VersionStatus.Working.Contains(v.Status)).Select(v => v.Status).FirstOrDefault(),
                p.NextReviewAt, p.UpdatedAt,
            })
            .ToListAsync();

        var items = rows.Select(r =>
        {
            var canSeeDrafts = Permissions.CanViewDrafts(me, new Procedure
            {
                Code = r.Code, Title = r.Title, OwnerId = r.OwnerId, DepartmentId = r.DepartmentId, Status = r.Status,
            });
            return new ProcedureListItem(r.Id, r.Code, r.Title, r.Status, r.DepartmentId, r.DepartmentName, r.CategoryId,
                r.CategoryName, r.OwnerName, r.CurrentVersionNo, canSeeDrafts ? r.WorkingStatus : null, r.NextReviewAt, r.UpdatedAt);
        }).ToList();

        return Results.Ok(new { items, total, page, pageSize });
    }

    private static async Task<string> NextCode(PbmDbContext db, string prefix)
    {
        var stem = prefix + "-PR-";
        var codes = await db.Procedures.Where(p => p.Code.StartsWith(stem)).Select(p => p.Code).ToListAsync();
        var max = codes.Select(c => int.TryParse(c[stem.Length..], out var n) ? n : 0).DefaultIfEmpty(0).Max();
        return $"{stem}{max + 1:D3}";
    }

    private static async Task<IResult> Create(CreateProcedureRequest req, HttpContext http, PbmDbContext db, Services.AuditService audit)
    {
        var me = http.CurrentUser();
        var title = Validate.Required(req.Title, "عنوان الإجراء", 200);
        var dept = await db.Departments.FindAsync(req.DepartmentId) ?? throw ApiException.BadRequest("اختر الإدارة", "validation");
        if (!Permissions.CanCreateIn(me, dept.Id))
            throw ApiException.Forbidden("لا تملك صلاحية إنشاء إجراء في هذه الإدارة");
        if (req.CategoryId is { } c && !await db.Categories.AnyAsync(x => x.Id == c))
            throw ApiException.BadRequest("التصنيف غير موجود", "validation");
        var ownerId = req.OwnerId ?? me.Id;
        if (!await db.Users.AnyAsync(u => u.Id == ownerId && u.IsActive))
            throw ApiException.BadRequest("مالك الإجراء غير موجود أو غير نشط", "validation");

        var procedure = new Procedure
        {
            Code = await NextCode(db, dept.CodePrefix),
            Title = title,
            DepartmentId = dept.Id,
            CategoryId = req.CategoryId,
            OwnerId = ownerId,
            ReviewCycleMonths = Validate.Range(req.ReviewCycleMonths ?? 12, "دورة المراجعة بالأشهر", 1, 60),
        };
        var version = new ProcedureVersion { Title = title, VersionNo = 1, CreatedById = me.Id };
        procedure.Versions.Add(version);
        db.Procedures.Add(procedure);
        audit.Add("procedure.created", "procedure", procedure.Id, new { procedure.Code, title });

        // إعادة المحاولة إن سبق مستخدم آخر لنفس الرمز.
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                await db.SaveChangesAsync();
                break;
            }
            catch (DbUpdateException ex) when (attempt < 5 &&
                ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation, ConstraintName: "IX_procedures_Code" })
            {
                procedure.Code = await NextCode(db, dept.CodePrefix);
            }
        }
        return Results.Ok(new { id = procedure.Id, code = procedure.Code, versionId = version.Id });
    }

    public static async Task<Procedure> LoadVisible(PbmDbContext db, Guid id, AppUser me)
    {
        var p = await db.Procedures.Include(x => x.Department).Include(x => x.Category).Include(x => x.Owner)
            .FirstOrDefaultAsync(x => x.Id == id);
        if (p is null || !Permissions.CanViewProcedure(me, p)) throw ApiException.NotFound("الإجراء غير موجود");
        return p;
    }

    private static async Task<IResult> Get(Guid id, HttpContext http, PbmDbContext db)
    {
        var me = http.CurrentUser();
        var p = await LoadVisible(db, id, me);
        var canSeeDrafts = Permissions.CanViewDrafts(me, p);
        var versions = await db.Versions.AsNoTracking().Where(v => v.ProcedureId == id)
            .Where(v => canSeeDrafts || v.Status == VersionStatus.Published || v.Status == VersionStatus.Superseded)
            .OrderByDescending(v => v.VersionNo)
            .Select(v => new VersionSummary(v.Id, v.VersionNo, v.Status, v.Title, v.ChangeSummary, v.EffectiveDate,
                v.PublishedAt, v.CreatedBy.Name, v.CreatedAt))
            .ToListAsync();
        var working = versions.FirstOrDefault(v => VersionStatus.Working.Contains(v.Status));
        var canEdit = Permissions.CanEdit(me, p);

        return Results.Ok(new
        {
            p.Id, p.Code, p.Title, p.Status,
            Department = new { p.Department.Id, p.Department.Name },
            Category = p.Category is null ? null : new { p.Category.Id, p.Category.Name },
            Owner = new { p.Owner.Id, p.Owner.Name },
            p.ReviewCycleMonths, p.NextReviewAt, p.CreatedAt, p.UpdatedAt, p.ArchivedAt,
            p.CurrentVersionId,
            WorkingVersionId = working?.Id,
            Versions = versions,
            Permissions = new
            {
                CanEdit = canEdit,
                CanNewDraft = canEdit && p.Status == ProcedureStatus.Published && working is null,
                CanArchive = Permissions.CanArchive(me) && p.Status != ProcedureStatus.Archived,
                CanRestore = Permissions.CanArchive(me) && p.Status == ProcedureStatus.Archived,
                CanConfirmReview = (canEdit || me.IsQuality) && p.Status == ProcedureStatus.Published,
            },
        });
    }

    private static async Task<IResult> Update(Guid id, UpdateProcedureRequest req, HttpContext http, PbmDbContext db, Services.AuditService audit)
    {
        var me = http.CurrentUser();
        var p = await LoadVisible(db, id, me);
        if (!Permissions.CanEdit(me, p)) throw ApiException.Forbidden();
        if (req.CategoryId is { } c && !await db.Categories.AnyAsync(x => x.Id == c))
            throw ApiException.BadRequest("التصنيف غير موجود", "validation");
        if (!await db.Users.AnyAsync(u => u.Id == req.OwnerId && u.IsActive))
            throw ApiException.BadRequest("مالك الإجراء غير موجود أو غير نشط", "validation");
        var cycle = Validate.Range(req.ReviewCycleMonths, "دورة المراجعة بالأشهر", 1, 60);

        audit.Add("procedure.updated", "procedure", p.Id, new
        {
            before = new { p.CategoryId, p.OwnerId, p.ReviewCycleMonths },
            after = new { req.CategoryId, req.OwnerId, ReviewCycleMonths = cycle },
        });
        if (cycle != p.ReviewCycleMonths && p.CurrentVersionId is { } cv)
        {
            var effective = await db.Versions.Where(v => v.Id == cv).Select(v => v.EffectiveDate).FirstOrDefaultAsync();
            if (effective is { } e) p.NextReviewAt = e.AddMonths(cycle);
        }
        p.CategoryId = req.CategoryId;
        p.OwnerId = req.OwnerId;
        p.ReviewCycleMonths = cycle;
        p.UpdatedAt = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync();
        return Results.NoContent();
    }

    /// <summary>بدء مسودة تعديل من الإصدار المنشور (تُنسخ المحتويات والخطوات والمرفقات).</summary>
    private static async Task<IResult> NewDraft(Guid id, HttpContext http, PbmDbContext db, Services.AuditService audit)
    {
        var me = http.CurrentUser();
        var p = await LoadVisible(db, id, me);
        if (!Permissions.CanEdit(me, p)) throw ApiException.Forbidden();
        if (p.Status != ProcedureStatus.Published || p.CurrentVersionId is null)
            throw ApiException.Conflict("لا يوجد إصدار منشور لبدء تعديل منه", "not_published");
        if (await db.Versions.AnyAsync(v => v.ProcedureId == id && VersionStatus.Working.Contains(v.Status)))
            throw ApiException.Conflict("يوجد إصدار قيد العمل لهذا الإجراء بالفعل", "working_exists");

        var source = await db.Versions.AsNoTracking().Include(v => v.Steps).Include(v => v.Attachments)
            .FirstAsync(v => v.Id == p.CurrentVersionId);
        var maxNo = await db.Versions.Where(v => v.ProcedureId == id).MaxAsync(v => v.VersionNo);
        var draft = new ProcedureVersion
        {
            ProcedureId = id,
            VersionNo = maxNo + 1,
            Title = source.Title,
            Purpose = source.Purpose,
            Scope = source.Scope,
            Definitions = source.Definitions,
            Responsibilities = source.Responsibilities,
            References = source.References,
            CreatedById = me.Id,
            Steps = source.Steps.OrderBy(s => s.Seq).Select(s => new ProcedureStep
            {
                Seq = s.Seq, Title = s.Title, Description = s.Description, Responsible = s.Responsible,
                Duration = s.Duration, Inputs = s.Inputs, Outputs = s.Outputs,
            }).ToList(),
            Attachments = source.Attachments.Select(a => new Attachment
            {
                Kind = a.Kind, FileName = a.FileName, ContentType = a.ContentType, Size = a.Size,
                ContentId = a.ContentId, UploadedById = a.UploadedById, CreatedAt = a.CreatedAt,
            }).ToList(),
        };
        db.Versions.Add(draft);
        p.UpdatedAt = DateTimeOffset.UtcNow;
        audit.Add("version.created", "procedure", p.Id, new { versionId = draft.Id, draft.VersionNo });
        await db.SaveChangesAsync();
        return Results.Ok(new { versionId = draft.Id });
    }

    private static async Task<IResult> Archive(Guid id, HttpContext http, PbmDbContext db, Services.AuditService audit)
    {
        var me = http.CurrentUser();
        var p = await LoadVisible(db, id, me);
        if (!Permissions.CanArchive(me)) throw ApiException.Forbidden();
        if (p.Status == ProcedureStatus.Archived) throw ApiException.Conflict("الإجراء مؤرشف بالفعل", "invalid_state");
        p.Status = ProcedureStatus.Archived;
        p.ArchivedAt = DateTimeOffset.UtcNow;
        p.UpdatedAt = DateTimeOffset.UtcNow;
        audit.Add("procedure.archived", "procedure", p.Id, new { p.Code });
        await db.SaveChangesAsync();
        return Results.NoContent();
    }

    private static async Task<IResult> Restore(Guid id, HttpContext http, PbmDbContext db, Services.AuditService audit)
    {
        var me = http.CurrentUser();
        var p = await LoadVisible(db, id, me);
        if (!Permissions.CanArchive(me)) throw ApiException.Forbidden();
        if (p.Status != ProcedureStatus.Archived) throw ApiException.Conflict("الإجراء غير مؤرشف", "invalid_state");
        p.Status = p.CurrentVersionId is null ? ProcedureStatus.Draft : ProcedureStatus.Published;
        p.ArchivedAt = null;
        p.UpdatedAt = DateTimeOffset.UtcNow;
        audit.Add("procedure.restored", "procedure", p.Id, new { p.Code });
        await db.SaveChangesAsync();
        return Results.NoContent();
    }

    /// <summary>تأكيد المراجعة الدورية دون تغيير: يُرحَّل موعد المراجعة القادم.</summary>
    private static async Task<IResult> ConfirmReview(Guid id, HttpContext http, PbmDbContext db, Services.AuditService audit)
    {
        var me = http.CurrentUser();
        var p = await LoadVisible(db, id, me);
        if (!(Permissions.CanEdit(me, p) || me.IsQuality)) throw ApiException.Forbidden();
        if (p.Status != ProcedureStatus.Published) throw ApiException.Conflict("الإجراء غير منشور", "invalid_state");
        p.NextReviewAt = DateOnly.FromDateTime(DateTime.UtcNow).AddMonths(p.ReviewCycleMonths);
        p.UpdatedAt = DateTimeOffset.UtcNow;
        audit.Add("procedure.review_confirmed", "procedure", p.Id, new { p.NextReviewAt });
        await db.SaveChangesAsync();
        return Results.Ok(new { p.NextReviewAt });
    }
}
