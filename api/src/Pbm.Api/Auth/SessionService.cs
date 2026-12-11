using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Pbm.Api.Data;
using Pbm.Api.Infrastructure;

namespace Pbm.Api.Auth;

/// <summary>جلسات مخزّنة في قاعدة البيانات: الكوكي يحمل رمزاً عشوائياً، والقاعدة تحفظ بصمته فقط.</summary>
public class SessionService(PbmDbContext db, IOptions<AppOptions> options)
{
    public const string CookieName = "pbm_session";
    public const string SessionItemKey = "pbm:session-id";
    private readonly AppOptions _opt = options.Value;

    public static string Hash(string token) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(token)));

    public async Task CreateAsync(User user, HttpContext context)
    {
        var token = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32))
            .TrimEnd('=').Replace('+', '-').Replace('/', '_');
        var now = DateTimeOffset.UtcNow;
        var ua = context.Request.Headers.UserAgent.ToString();
        db.Sessions.Add(new Session
        {
            Id = Hash(token),
            UserId = user.Id,
            CreatedAt = now,
            LastSeenAt = now,
            ExpiresAt = now.AddHours(_opt.SessionAbsoluteHours),
            Ip = context.ClientIp(),
            UserAgent = ua.Length > 300 ? ua[..300] : ua,
        });
        await db.SaveChangesAsync();

        context.Response.Cookies.Append(CookieName, token, new CookieOptions
        {
            HttpOnly = true,
            Secure = _opt.SecureCookies,
            SameSite = SameSiteMode.Lax,
            Path = "/api",
            Expires = now.AddHours(_opt.SessionAbsoluteHours),
        });
    }

    public async Task RevokeCurrentAsync(HttpContext context)
    {
        if (context.Items[SessionItemKey] is string id)
            await db.Sessions.Where(s => s.Id == id).ExecuteDeleteAsync();
        ClearCookie(context);
    }

    public Task RevokeAllAsync(Guid userId, string? exceptSessionId = null) =>
        db.Sessions.Where(s => s.UserId == userId && s.Id != exceptSessionId).ExecuteDeleteAsync();

    public void ClearCookie(HttpContext context) =>
        context.Response.Cookies.Delete(CookieName, new CookieOptions
        {
            HttpOnly = true,
            Secure = _opt.SecureCookies,
            SameSite = SameSiteMode.Lax,
            Path = "/api",
        });
}
