using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Pbm.Api.Auth;
using Pbm.Api.Data;
using Pbm.Api.Infrastructure;
using Pbm.Api.Services;

namespace Pbm.Api.Endpoints;

/// <summary>إدارة المستخدمين والإدارات والتصنيفات والإعدادات وسجل التدقيق.</summary>
public static partial class AdminEndpoints
{
    public const string AdminPolicy = "admin";
    public const string QualityPolicy = "quality-or-admin";

    public record UserDto(
        Guid Id, string Name, string Email, Guid? DepartmentId, string? DepartmentName, string? JobTitle,
        string[] Roles, bool IsActive, bool MustChangePassword, DateTimeOffset? LockedUntil,
        DateTimeOffset? LastLoginAt, DateTimeOffset CreatedAt);
    public record CreateUserRequest(string? Name, string? Email, Guid? DepartmentId, string? JobTitle, string[]? Roles, string? Password);
    public record UpdateUserRequest(string? Name, string? Email, Guid? DepartmentId, string? JobTitle, string[]? Roles, bool IsActive);
    public record ResetPasswordRequest(string? Password);

    public record DepartmentDto(Guid Id, string Name, string CodePrefix, Guid? ParentId, int UserCount, int ProcedureCount);
    public record DepartmentRequest(string? Name, string? CodePrefix, Guid? ParentId);

    public record CategoryDto(Guid Id, string Name, string? Description, int ProcedureCount);
    public record CategoryRequest(string? Name, string? Description);

    public record SettingsRequest(string? OrgName, int ApprovalLevels);

    [GeneratedRegex("^[A-Z]{2,6}$")]
    private static partial Regex CodePrefixRegex();

    public static void MapAdminEndpoints(this IEndpointRouteBuilder app)
    {
        var users = app.MapGroup("/api/users").RequireAuthorization(AdminPolicy);
        users.MapGet("/", ListUsers);
        users.MapPost("/", CreateUser);
        users.MapPut("/{id:guid}", UpdateUser);
        users.MapPost("/{id:guid}/reset-password", ResetPassword);
        // قائمة مختصرة لاختيار مالك الإجراء.
        app.MapGet("/api/users/options", UserOptions).RequireAuthorization();

        var depts = app.MapGroup("/api/departments").RequireAuthorization();
        depts.MapGet("/", ListDepartments);
        depts.MapPost("/", CreateDepartment).RequireAuthorization(AdminPolicy);
        depts.MapPut("/{id:guid}", UpdateDepartment).RequireAuthorization(AdminPolicy);
        depts.MapDelete("/{id:guid}", DeleteDepartment).RequireAuthorization(AdminPolicy);

        var cats = app.MapGroup("/api/categories").RequireAuthorization();
        cats.MapGet("/", ListCategories);
        cats.MapPost("/", CreateCategory).RequireAuthorization(QualityPolicy);
        cats.MapPut("/{id:guid}", UpdateCategory).RequireAuthorization(QualityPolicy);
        cats.MapDelete("/{id:guid}", DeleteCategory).RequireAuthorization(QualityPolicy);

        app.MapGet("/api/settings", async (SettingsService s) => await s.GetAsync()).RequireAuthorization();
        app.MapPut("/api/settings", UpdateSettings).RequireAuthorization(AdminPolicy);

        app.MapGet("/api/audit", ListAudit).RequireAuthorization(QualityPolicy);
    }

    // ---------------- المستخدمون ----------------

    private static IQueryable<UserDto> ProjectUsers(IQueryable<User> q) => q.Select(u => new UserDto(
        u.Id, u.Name, u.Email, u.DepartmentId, u.Department != null ? u.Department.Name : null, u.JobTitle,
        u.Roles.Select(r => r.Role).ToArray(), u.IsActive, u.MustChangePassword, u.LockedUntil, u.LastLoginAt, u.CreatedAt));

    private static async Task<List<UserDto>> ListUsers(PbmDbContext db) =>
        await ProjectUsers(db.Users.AsNoTracking().OrderBy(u => u.Name)).ToListAsync();

    private static async Task<IResult> UserOptions(HttpContext http, PbmDbContext db)
    {
        var me = http.CurrentUser();
        if (!(me.IsAdmin || me.IsQuality || me.Has(Roles.Author))) throw ApiException.Forbidden();
        var list = await db.Users.AsNoTracking().Where(u => u.IsActive).OrderBy(u => u.Name)
            .Select(u => new { u.Id, u.Name, u.DepartmentId }).ToListAsync();
        return Results.Ok(list);
    }

    private static string[] ValidateRoles(string[]? roles)
    {
        var list = (roles ?? []).Select(r => r.Trim()).Distinct().ToArray();
        if (list.Length == 0) throw ApiException.BadRequest("اختر دوراً واحداً على الأقل", "validation");
        if (list.Any(r => !Roles.All.Contains(r))) throw ApiException.BadRequest("دور غير معروف", "validation");
        return list;
    }

    private static async Task ValidateDepartment(PbmDbContext db, Guid? departmentId, string[] roles)
    {
        if (departmentId is { } d && !await db.Departments.AnyAsync(x => x.Id == d))
            throw ApiException.BadRequest("الإدارة غير موجودة", "validation");
        if (departmentId is null && (roles.Contains(Roles.Author) || roles.Contains(Roles.Reviewer)))
            throw ApiException.BadRequest("دورا «مالك إجراء» و«مراجع» يتطلبان تحديد الإدارة", "validation");
    }

    private static async Task<IResult> CreateUser(
        CreateUserRequest req, PbmDbContext db, AuditService audit, IPasswordHasher<User> hasher)
    {
        var roles = ValidateRoles(req.Roles);
        await ValidateDepartment(db, req.DepartmentId, roles);
        var user = new User
        {
            Name = Validate.Required(req.Name, "الاسم", 150),
            Email = Validate.Email(req.Email),
            DepartmentId = req.DepartmentId,
            JobTitle = Validate.Optional(req.JobTitle, "المسمى الوظيفي", 150),
            MustChangePassword = true,
            Roles = roles.Select(r => new UserRole { Role = r }).ToList(),
        };
        if (await db.Users.AnyAsync(u => u.Email == user.Email))
            throw ApiException.Conflict("البريد الإلكتروني مستخدم لحساب آخر", "duplicate");
        user.PasswordHash = hasher.HashPassword(user, Validate.Password(req.Password));
        db.Users.Add(user);
        audit.Add("user.created", "user", user.Id, new { user.Email, roles });
        await db.SaveChangesAsync();
        return Results.Ok(await ProjectUsers(db.Users.Where(u => u.Id == user.Id)).FirstAsync());
    }

    private static async Task<IResult> UpdateUser(
        Guid id, UpdateUserRequest req, HttpContext http, PbmDbContext db, AuditService audit, SessionService sessions)
    {
        var me = http.CurrentUser();
        var user = await db.Users.Include(u => u.Roles).FirstOrDefaultAsync(u => u.Id == id) ?? throw ApiException.NotFound();
        var roles = ValidateRoles(req.Roles);
        await ValidateDepartment(db, req.DepartmentId, roles);
        var email = Validate.Email(req.Email);
        if (email != user.Email && await db.Users.AnyAsync(u => u.Email == email))
            throw ApiException.Conflict("البريد الإلكتروني مستخدم لحساب آخر", "duplicate");

        var wasAdmin = user.Roles.Any(r => r.Role == Roles.Admin) && user.IsActive;
        var willBeAdmin = roles.Contains(Roles.Admin) && req.IsActive;
        if (user.Id == me.Id && !willBeAdmin)
            throw ApiException.BadRequest("لا يمكنك إزالة صلاحية مدير النظام عن حسابك أو تعطيله", "self_lockout");
        if (wasAdmin && !willBeAdmin &&
            !await db.Users.AnyAsync(u => u.Id != id && u.IsActive && u.Roles.Any(r => r.Role == Roles.Admin)))
            throw ApiException.BadRequest("يجب أن يبقى مدير نظام نشط واحد على الأقل", "last_admin");

        var before = new { user.Name, user.Email, user.DepartmentId, Roles = user.Roles.Select(r => r.Role).ToArray(), user.IsActive };
        user.Name = Validate.Required(req.Name, "الاسم", 150);
        user.Email = email;
        user.DepartmentId = req.DepartmentId;
        user.JobTitle = Validate.Optional(req.JobTitle, "المسمى الوظيفي", 150);
        user.IsActive = req.IsActive;
        user.UpdatedAt = DateTimeOffset.UtcNow;
        user.Roles.RemoveAll(r => !roles.Contains(r.Role));
        foreach (var r in roles.Where(r => user.Roles.All(x => x.Role != r))) user.Roles.Add(new UserRole { Role = r });

        audit.Add("user.updated", "user", user.Id, new { before, after = new { user.Name, user.Email, user.DepartmentId, roles, user.IsActive } });
        await db.SaveChangesAsync();
        if (!user.IsActive) await sessions.RevokeAllAsync(user.Id);
        return Results.Ok(await ProjectUsers(db.Users.Where(u => u.Id == user.Id)).FirstAsync());
    }

    private static async Task<IResult> ResetPassword(
        Guid id, ResetPasswordRequest req, PbmDbContext db, AuditService audit, SessionService sessions, IPasswordHasher<User> hasher)
    {
        var user = await db.Users.FirstOrDefaultAsync(u => u.Id == id) ?? throw ApiException.NotFound();
        user.PasswordHash = hasher.HashPassword(user, Validate.Password(req.Password));
        user.MustChangePassword = true;
        user.FailedLogins = 0;
        user.LockedUntil = null;
        user.UpdatedAt = DateTimeOffset.UtcNow;
        audit.Add("user.password_reset", "user", user.Id);
        await db.SaveChangesAsync();
        await sessions.RevokeAllAsync(user.Id);
        return Results.NoContent();
    }

    // ---------------- الإدارات ----------------

    private static async Task<List<DepartmentDto>> ListDepartments(PbmDbContext db) =>
        await db.Departments.AsNoTracking().OrderBy(d => d.Name)
            .Select(d => new DepartmentDto(d.Id, d.Name, d.CodePrefix, d.ParentId,
                db.Users.Count(u => u.DepartmentId == d.Id),
                db.Procedures.Count(p => p.DepartmentId == d.Id)))
            .ToListAsync();

    private static async Task<(string name, string prefix)> ValidateDepartmentRequest(PbmDbContext db, DepartmentRequest req, Guid? selfId)
    {
        var name = Validate.Required(req.Name, "اسم الإدارة", 150);
        var prefix = Validate.Required(req.CodePrefix, "رمز الإدارة", 6).ToUpperInvariant();
        if (!CodePrefixRegex().IsMatch(prefix))
            throw ApiException.BadRequest("رمز الإدارة من 2 إلى 6 حروف إنجليزية، مثل HR", "validation");
        if (await db.Departments.AnyAsync(d => d.CodePrefix == prefix && d.Id != selfId))
            throw ApiException.Conflict("رمز الإدارة مستخدم لإدارة أخرى", "duplicate");

        // منع الحلقات في التسلسل الهرمي.
        var parent = req.ParentId;
        var guard = 0;
        while (parent is { } p)
        {
            if (p == selfId || ++guard > 50) throw ApiException.BadRequest("لا يمكن جعل الإدارة تابعة لنفسها", "validation");
            var next = await db.Departments.Where(d => d.Id == p).Select(d => new { d.ParentId }).FirstOrDefaultAsync()
                ?? throw ApiException.BadRequest("الإدارة الأم غير موجودة", "validation");
            parent = next.ParentId;
        }
        return (name, prefix);
    }

    private static async Task<IResult> CreateDepartment(DepartmentRequest req, PbmDbContext db, AuditService audit)
    {
        var (name, prefix) = await ValidateDepartmentRequest(db, req, null);
        var dept = new Department { Name = name, CodePrefix = prefix, ParentId = req.ParentId };
        db.Departments.Add(dept);
        audit.Add("department.created", "department", dept.Id, new { name, prefix });
        await db.SaveChangesAsync();
        return Results.Ok(new DepartmentDto(dept.Id, dept.Name, dept.CodePrefix, dept.ParentId, 0, 0));
    }

    private static async Task<IResult> UpdateDepartment(Guid id, DepartmentRequest req, PbmDbContext db, AuditService audit)
    {
        var dept = await db.Departments.FindAsync(id) ?? throw ApiException.NotFound();
        var (name, prefix) = await ValidateDepartmentRequest(db, req, id);
        audit.Add("department.updated", "department", id, new { before = new { dept.Name, dept.CodePrefix }, after = new { name, prefix } });
        dept.Name = name;
        dept.CodePrefix = prefix;
        dept.ParentId = req.ParentId;
        await db.SaveChangesAsync();
        return Results.NoContent();
    }

    private static async Task<IResult> DeleteDepartment(Guid id, PbmDbContext db, AuditService audit)
    {
        var dept = await db.Departments.FindAsync(id) ?? throw ApiException.NotFound();
        if (await db.Procedures.AnyAsync(p => p.DepartmentId == id) || await db.Users.AnyAsync(u => u.DepartmentId == id)
            || await db.Departments.AnyAsync(d => d.ParentId == id))
            throw ApiException.Conflict("لا يمكن حذف إدارة مرتبطة بإجراءات أو مستخدمين أو إدارات فرعية", "in_use");
        db.Departments.Remove(dept);
        audit.Add("department.deleted", "department", id, new { dept.Name, dept.CodePrefix });
        await db.SaveChangesAsync();
        return Results.NoContent();
    }

    // ---------------- التصنيفات ----------------

    private static async Task<List<CategoryDto>> ListCategories(PbmDbContext db) =>
        await db.Categories.AsNoTracking().OrderBy(c => c.Name)
            .Select(c => new CategoryDto(c.Id, c.Name, c.Description, db.Procedures.Count(p => p.CategoryId == c.Id)))
            .ToListAsync();

    private static async Task<IResult> CreateCategory(CategoryRequest req, PbmDbContext db, AuditService audit)
    {
        var name = Validate.Required(req.Name, "اسم التصنيف", 150);
        if (await db.Categories.AnyAsync(c => c.Name == name)) throw ApiException.Conflict("التصنيف موجود مسبقاً", "duplicate");
        var cat = new Category { Name = name, Description = Validate.Optional(req.Description, "الوصف", 500) };
        db.Categories.Add(cat);
        audit.Add("category.created", "category", cat.Id, new { name });
        await db.SaveChangesAsync();
        return Results.Ok(new CategoryDto(cat.Id, cat.Name, cat.Description, 0));
    }

    private static async Task<IResult> UpdateCategory(Guid id, CategoryRequest req, PbmDbContext db, AuditService audit)
    {
        var cat = await db.Categories.FindAsync(id) ?? throw ApiException.NotFound();
        var name = Validate.Required(req.Name, "اسم التصنيف", 150);
        if (await db.Categories.AnyAsync(c => c.Name == name && c.Id != id)) throw ApiException.Conflict("التصنيف موجود مسبقاً", "duplicate");
        audit.Add("category.updated", "category", id, new { before = cat.Name, after = name });
        cat.Name = name;
        cat.Description = Validate.Optional(req.Description, "الوصف", 500);
        await db.SaveChangesAsync();
        return Results.NoContent();
    }

    private static async Task<IResult> DeleteCategory(Guid id, PbmDbContext db, AuditService audit)
    {
        var cat = await db.Categories.FindAsync(id) ?? throw ApiException.NotFound();
        db.Categories.Remove(cat);
        audit.Add("category.deleted", "category", id, new { cat.Name });
        await db.SaveChangesAsync();
        return Results.NoContent();
    }

    // ---------------- الإعدادات والتدقيق ----------------

    private static async Task<AppSettingsDto> UpdateSettings(SettingsRequest req, PbmDbContext db, SettingsService settings, AuditService audit)
    {
        var org = Validate.Required(req.OrgName, "اسم الجهة", 150);
        if (req.ApprovalLevels is not (1 or 2)) throw ApiException.BadRequest("مستويات الاعتماد إما 1 أو 2", "validation");
        var before = await settings.GetAsync();
        await settings.SetAsync(SettingsService.OrgNameKey, org);
        await settings.SetAsync(SettingsService.ApprovalLevelsKey, req.ApprovalLevels.ToString());
        audit.Add("settings.updated", "settings", null, new { before, after = new { orgName = org, approvalLevels = req.ApprovalLevels } });
        await db.SaveChangesAsync();
        return await settings.GetAsync();
    }

    private static async Task<IResult> ListAudit(
        PbmDbContext db, string? action, string? entityType, string? entityId, int page = 1, int pageSize = 50)
    {
        page = Math.Max(1, page);
        pageSize = Math.Clamp(pageSize, 1, 200);
        var q = db.AuditLogs.AsNoTracking();
        if (!string.IsNullOrWhiteSpace(action)) q = q.Where(a => a.Action.StartsWith(action));
        if (!string.IsNullOrWhiteSpace(entityType)) q = q.Where(a => a.EntityType == entityType);
        if (!string.IsNullOrWhiteSpace(entityId)) q = q.Where(a => a.EntityId == entityId);
        var total = await q.CountAsync();
        var items = await q.OrderByDescending(a => a.Id).Skip((page - 1) * pageSize).Take(pageSize)
            .Select(a => new { a.Id, a.ActorName, a.Action, a.EntityType, a.EntityId, a.Details, a.Ip, a.CreatedAt })
            .ToListAsync();
        return Results.Ok(new { items, total, page, pageSize });
    }
}
