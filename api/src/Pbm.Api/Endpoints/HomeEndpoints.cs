using Microsoft.EntityFrameworkCore;
using Pbm.Api.Auth;
using Pbm.Api.Data;
using Pbm.Api.Infrastructure;
using Pbm.Api.Services;

namespace Pbm.Api.Endpoints;

/// <summary>لوحة المعلومات والتنبيهات وفحص الصحة.</summary>
public static class HomeEndpoints
{
    public record TaskItem(Guid VersionId, Guid ProcedureId, string Code, string Title, int VersionNo, string Status,
        string DepartmentName, DateTimeOffset? SubmittedAt, string Action);

    public static void MapHomeEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/health", async (PbmDbContext db) =>
            await db.Database.CanConnectAsync()
                ? Results.Ok(new { status = "ok" })
                : Results.Json(new { status = "db_unavailable" }, statusCode: 503));

        app.MapGet("/api/dashboard", Dashboard).RequireAuthorization();

        var n = app.MapGroup("/api/notifications").RequireAuthorization();
        n.MapGet("/", ListNotifications);
        n.MapPost("/{id:guid}/read", MarkRead);
        n.MapPost("/read-all", MarkAllRead);
    }

    private static async Task<IResult> Dashboard(HttpContext http, PbmDbContext db, SettingsService settings)
    {
        var me = http.CurrentUser();
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var soon = today.AddDays(30);

        // مهامي: ما ينتظر مراجعتي أو اعتمادي (لا يشمل ما أعددته بنفسي).
        var active = db.Versions.AsNoTracking().Where(v => v.Procedure.Status != ProcedureStatus.Archived);
        var review = active.Where(v => v.Status == VersionStatus.InReview);
        if (!(me.IsAdmin || me.IsQuality))
            review = me.Has(Roles.Reviewer) && me.DepartmentId is { } dept
                ? review.Where(v => v.Procedure.DepartmentId == dept)
                : review.Where(_ => false);
        var pending = active.Where(v => v.Status == VersionStatus.PendingApproval);
        var approve = me.IsAdmin || me.IsQuality || me.Has(Roles.Approver)
            ? pending
            // في وضع المستوى الواحد يعتمد مدير الإدارة إجراءات إدارته.
            : (await settings.GetAsync()).ApprovalLevels == 1 && me.Has(Roles.Reviewer) && me.DepartmentId is { } ownDept
                ? pending.Where(v => v.Procedure.DepartmentId == ownDept)
                : active.Where(_ => false);
        if (!me.IsAdmin)
        {
            review = review.Where(v => v.CreatedById != me.Id);
            approve = approve.Where(v => v.CreatedById != me.Id);
        }

        static IQueryable<TaskItem> Project(IQueryable<ProcedureVersion> q, string action) => q.Select(v => new TaskItem(
            v.Id, v.ProcedureId, v.Procedure.Code, v.Title, v.VersionNo, v.Status, v.Procedure.Department.Name, v.SubmittedAt, action));

        var tasks = (await Project(review.OrderBy(v => v.SubmittedAt).Take(50), "review").ToListAsync())
            .Concat(await Project(approve.OrderBy(v => v.SubmittedAt).Take(50), "approve").ToListAsync())
            .OrderBy(t => t.SubmittedAt).ToList();

        // مسوداتي: الإصدارات قيد العمل التي أعددتها أو لإجراءات أملكها.
        var myWork = await active
            .Where(v => VersionStatus.Working.Contains(v.Status) && (v.CreatedById == me.Id || v.Procedure.OwnerId == me.Id))
            .OrderByDescending(v => v.UpdatedAt).Take(20)
            .Select(v => new { VersionId = v.Id, v.ProcedureId, v.Procedure.Code, v.Title, v.VersionNo, v.Status, v.UpdatedAt })
            .ToListAsync();

        var visible = ProcedureEndpoints.Visible(db.Procedures.AsNoTracking(), me);
        var published = visible.Where(p => p.Status == ProcedureStatus.Published);

        // المراجعة الدورية المستحقة خلال 30 يوماً: لمن يملك الإجراء أو يديره.
        var dueQuery = published.Where(p => p.NextReviewAt != null && p.NextReviewAt <= soon);
        if (!(me.IsAdmin || me.IsQuality))
            dueQuery = dueQuery.Where(p => p.OwnerId == me.Id
                || (me.Has(Roles.Author) && me.DepartmentId != null && p.DepartmentId == me.DepartmentId));
        var dueForReview = await dueQuery.OrderBy(p => p.NextReviewAt).Take(20)
            .Select(p => new { ProcedureId = p.Id, p.Code, p.Title, p.NextReviewAt, OwnerName = p.Owner.Name, Overdue = p.NextReviewAt < today })
            .ToListAsync();

        var recentlyPublished = await db.Versions.AsNoTracking()
            .Where(v => v.Status == VersionStatus.Published && v.Procedure.Status == ProcedureStatus.Published)
            .OrderByDescending(v => v.PublishedAt).Take(8)
            .Select(v => new { VersionId = v.Id, v.ProcedureId, v.Procedure.Code, v.Title, v.VersionNo, v.PublishedAt, DepartmentName = v.Procedure.Department.Name })
            .ToListAsync();

        var stats = new
        {
            Published = await published.CountAsync(),
            InProgress = await visible.CountAsync(p => p.Status != ProcedureStatus.Archived
                && p.Versions.Any(v => VersionStatus.Working.Contains(v.Status))),
            DueForReview = await dueQuery.CountAsync(),
            MyTasks = tasks.Count,
        };

        return Results.Ok(new { stats, tasks, myWork, dueForReview, recentlyPublished });
    }

    private static async Task<IResult> ListNotifications(HttpContext http, PbmDbContext db)
    {
        var me = http.CurrentUser();
        var mine = db.Notifications.AsNoTracking().Where(n => n.UserId == me.Id);
        var items = await mine.OrderByDescending(n => n.CreatedAt).Take(50)
            .Select(n => new { n.Id, n.Title, n.Body, n.Link, n.ReadAt, n.CreatedAt }).ToListAsync();
        var unreadCount = await mine.CountAsync(n => n.ReadAt == null);
        return Results.Ok(new { items, unreadCount });
    }

    private static async Task<IResult> MarkRead(Guid id, HttpContext http, PbmDbContext db)
    {
        var me = http.CurrentUser();
        await db.Notifications.Where(n => n.Id == id && n.UserId == me.Id && n.ReadAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(n => n.ReadAt, DateTimeOffset.UtcNow));
        return Results.NoContent();
    }

    private static async Task<IResult> MarkAllRead(HttpContext http, PbmDbContext db)
    {
        var me = http.CurrentUser();
        await db.Notifications.Where(n => n.UserId == me.Id && n.ReadAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(n => n.ReadAt, DateTimeOffset.UtcNow));
        return Results.NoContent();
    }
}
