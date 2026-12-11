using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Pbm.Api.Auth;
using Pbm.Api.Data;
using Pbm.Api.Infrastructure;
using Pbm.Api.Services;

namespace Pbm.Api.Endpoints;

public static class AuthEndpoints
{
    public record LoginRequest(string? Email, string? Password);
    public record ChangePasswordRequest(string? CurrentPassword, string? NewPassword);
    public record SetupRequest(string? Token, string? OrgName, string? Name, string? Email, string? Password);

    public record MeDto(
        Guid Id, string Name, string Email, Guid? DepartmentId, string? DepartmentName, string? JobTitle,
        string[] Roles, bool MustChangePassword, AppSettingsDto Settings);

    private const string InvalidCredentials = "البريد الإلكتروني أو كلمة المرور غير صحيحة";

    // تجزئة وهمية للتحقق منها عند عدم وجود المستخدم، كي يتساوى زمن الاستجابة.
    private static readonly Lazy<string> DummyHash = new(() =>
        new PasswordHasher<User>().HashPassword(new User { Name = "x", Email = "x" }, Guid.NewGuid().ToString()));

    public static void MapAuthEndpoints(this IEndpointRouteBuilder app)
    {
        var auth = app.MapGroup("/api/auth");
        auth.MapPost("/login", Login).RequireRateLimiting(RateLimits.Auth);
        auth.MapPost("/logout", Logout);
        auth.MapGet("/me", Me).RequireAuthorization();
        auth.MapPost("/change-password", ChangePassword).RequireAuthorization().RequireRateLimiting(RateLimits.Auth);

        var setup = app.MapGroup("/api/setup");
        setup.MapGet("/status", SetupStatus);
        setup.MapPost("/", Setup).RequireRateLimiting(RateLimits.Auth);
    }

    public static async Task<MeDto> BuildMe(PbmDbContext db, SettingsService settings, Guid userId)
    {
        var u = await db.Users.AsNoTracking().Include(x => x.Roles).Include(x => x.Department)
            .FirstOrDefaultAsync(x => x.Id == userId) ?? throw new ApiException(401, "يلزم تسجيل الدخول", "unauthenticated");
        return new MeDto(u.Id, u.Name, u.Email, u.DepartmentId, u.Department?.Name, u.JobTitle,
            u.Roles.Select(r => r.Role).Order().ToArray(), u.MustChangePassword, await settings.GetAsync());
    }

    private static async Task<IResult> Login(
        LoginRequest req, HttpContext http, PbmDbContext db, SessionService sessions, AuditService audit,
        SettingsService settings, IOptions<AppOptions> options, IPasswordHasher<User> hasher)
    {
        var email = (req.Email ?? "").Trim().ToLowerInvariant();
        var password = req.Password ?? "";
        if (email.Length == 0 || password.Length == 0 || email.Length > 254 || password.Length > 200)
            throw new ApiException(401, InvalidCredentials, "invalid_credentials");

        var user = await db.Users.Include(u => u.Roles).FirstOrDefaultAsync(u => u.Email == email);
        if (user is null || !user.IsActive)
        {
            hasher.VerifyHashedPassword(new User { Name = "x", Email = "x" }, DummyHash.Value, password);
            throw new ApiException(401, InvalidCredentials, "invalid_credentials");
        }

        var now = DateTimeOffset.UtcNow;
        var opt = options.Value;
        if (user.LockedUntil > now)
        {
            var minutes = (int)Math.Ceiling((user.LockedUntil.Value - now).TotalMinutes);
            throw new ApiException(429, $"تم إيقاف الدخول مؤقتاً بسبب محاولات فاشلة متكررة. حاول بعد {minutes} دقيقة.", "locked");
        }

        var result = hasher.VerifyHashedPassword(user, user.PasswordHash, password);
        if (result == PasswordVerificationResult.Failed)
        {
            user.FailedLogins++;
            var locked = user.FailedLogins >= opt.MaxFailedLogins;
            if (locked)
            {
                user.LockedUntil = now.AddMinutes(opt.LockoutMinutes);
                user.FailedLogins = 0;
            }
            audit.Add(locked ? "user.locked" : "auth.login_failed", "user", user.Id, actor: null);
            await db.SaveChangesAsync();
            throw new ApiException(401, InvalidCredentials, "invalid_credentials");
        }

        if (result == PasswordVerificationResult.SuccessRehashNeeded)
            user.PasswordHash = hasher.HashPassword(user, password);
        user.FailedLogins = 0;
        user.LockedUntil = null;
        user.LastLoginAt = now;
        audit.Add("auth.login", "user", user.Id, actor: AppUser.From(user));
        await db.SaveChangesAsync();

        await sessions.CreateAsync(user, http);
        return Results.Ok(await BuildMe(db, settings, user.Id));
    }

    private static async Task<IResult> Logout(HttpContext http, SessionService sessions)
    {
        await sessions.RevokeCurrentAsync(http);
        return Results.NoContent();
    }

    private static async Task<MeDto> Me(HttpContext http, PbmDbContext db, SettingsService settings) =>
        await BuildMe(db, settings, http.CurrentUser().Id);

    private static async Task<IResult> ChangePassword(
        ChangePasswordRequest req, HttpContext http, PbmDbContext db, SessionService sessions,
        AuditService audit, IPasswordHasher<User> hasher)
    {
        var me = http.CurrentUser();
        var user = await db.Users.FirstAsync(u => u.Id == me.Id);
        if (hasher.VerifyHashedPassword(user, user.PasswordHash, req.CurrentPassword ?? "") == PasswordVerificationResult.Failed)
            throw ApiException.BadRequest("كلمة المرور الحالية غير صحيحة", "wrong_password");
        var newPassword = Validate.Password(req.NewPassword);
        if (newPassword == req.CurrentPassword)
            throw ApiException.BadRequest("كلمة المرور الجديدة يجب أن تختلف عن الحالية", "same_password");

        user.PasswordHash = hasher.HashPassword(user, newPassword);
        user.MustChangePassword = false;
        user.UpdatedAt = DateTimeOffset.UtcNow;
        audit.Add("auth.password_changed", "user", user.Id);
        await db.SaveChangesAsync();
        // إنهاء الجلسات الأخرى عند تغيير كلمة المرور.
        await sessions.RevokeAllAsync(user.Id, http.Items[SessionService.SessionItemKey] as string);
        return Results.NoContent();
    }

    private static async Task<IResult> SetupStatus(PbmDbContext db, IOptions<AppOptions> options) =>
        Results.Ok(new
        {
            required = !await db.Users.AnyAsync(),
            enabled = !string.IsNullOrEmpty(options.Value.SetupToken),
        });

    /// <summary>إنشاء أول مدير نظام. يعمل مرة واحدة فقط، ويتطلب رمز التهيئة من متغيرات البيئة.</summary>
    private static async Task<IResult> Setup(
        SetupRequest req, HttpContext http, PbmDbContext db, SessionService sessions, AuditService audit,
        SettingsService settings, IOptions<AppOptions> options, IPasswordHasher<User> hasher)
    {
        var expected = options.Value.SetupToken;
        if (string.IsNullOrEmpty(expected))
            throw ApiException.Forbidden("التهيئة غير مفعّلة على الخادم");
        if (!CryptographicOperations.FixedTimeEquals(
                SHA256.HashData(Encoding.UTF8.GetBytes(req.Token ?? "")),
                SHA256.HashData(Encoding.UTF8.GetBytes(expected))))
            throw ApiException.Forbidden("رمز التهيئة غير صحيح");

        var name = Validate.Required(req.Name, "الاسم", 150);
        var email = Validate.Email(req.Email);
        var password = Validate.Password(req.Password);
        var orgName = Validate.Optional(req.OrgName, "اسم الجهة", 150);

        await using var tx = await db.Database.BeginTransactionAsync();
        // قفل يمنع تنفيذ التهيئة مرتين بالتوازي.
        await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(7340021)");
        if (await db.Users.AnyAsync())
            throw ApiException.Conflict("تمت تهيئة النظام مسبقاً", "already_setup");

        var user = new User { Name = name, Email = email, Roles = [new UserRole { Role = Roles.Admin }] };
        user.PasswordHash = hasher.HashPassword(user, password);
        user.LastLoginAt = DateTimeOffset.UtcNow;
        db.Users.Add(user);
        if (orgName.Length > 0) await settings.SetAsync(SettingsService.OrgNameKey, orgName);
        audit.Add("system.setup", "user", user.Id, actor: AppUser.From(user));
        await db.SaveChangesAsync();
        await tx.CommitAsync();

        await sessions.CreateAsync(user, http);
        return Results.Ok(await BuildMe(db, settings, user.Id));
    }
}
