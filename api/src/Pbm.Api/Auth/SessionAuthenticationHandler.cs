using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Pbm.Api.Data;
using Pbm.Api.Infrastructure;

namespace Pbm.Api.Auth;

public class SessionAuthenticationHandler(
    IOptionsMonitor<AuthenticationSchemeOptions> options,
    ILoggerFactory logger,
    UrlEncoder encoder,
    PbmDbContext db,
    IOptions<AppOptions> appOptions)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    public const string SchemeName = "PbmSession";

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var token = Request.Cookies[SessionService.CookieName];
        if (string.IsNullOrEmpty(token) || token.Length > 200) return AuthenticateResult.NoResult();

        var id = SessionService.Hash(token);
        var session = await db.Sessions
            .Include(s => s.User).ThenInclude(u => u.Roles)
            .FirstOrDefaultAsync(s => s.Id == id);
        if (session is null) return AuthenticateResult.NoResult();

        var now = DateTimeOffset.UtcNow;
        var opt = appOptions.Value;
        if (now >= session.ExpiresAt || now - session.LastSeenAt > TimeSpan.FromMinutes(opt.SessionIdleMinutes) || !session.User.IsActive)
        {
            await db.Sessions.Where(s => s.Id == id).ExecuteDeleteAsync();
            return AuthenticateResult.NoResult();
        }

        // تحديث وقت آخر نشاط مرة كل دقيقة على الأكثر لتقليل الكتابة.
        if (now - session.LastSeenAt > TimeSpan.FromMinutes(1))
            await db.Sessions.Where(s => s.Id == id).ExecuteUpdateAsync(s => s.SetProperty(x => x.LastSeenAt, now));

        Context.Items[SessionService.SessionItemKey] = id;
        var principal = AppUser.ToPrincipal(session.User, SchemeName);
        return AuthenticateResult.Success(new AuthenticationTicket(principal, SchemeName));
    }

    protected override async Task HandleChallengeAsync(AuthenticationProperties properties)
    {
        Response.StatusCode = 401;
        await Response.WriteAsJsonAsync(new { error = "يلزم تسجيل الدخول", code = "unauthenticated" });
    }

    protected override async Task HandleForbiddenAsync(AuthenticationProperties properties)
    {
        Response.StatusCode = 403;
        await Response.WriteAsJsonAsync(new { error = "لا تملك صلاحية تنفيذ هذا الإجراء", code = "forbidden" });
    }
}
