using System.Security.Claims;
using Pbm.Api.Data;
using Pbm.Api.Infrastructure;

namespace Pbm.Api.Auth;

/// <summary>المستخدم الحالي كما تبنيه طبقة المصادقة من الجلسة.</summary>
public sealed record AppUser(Guid Id, string Name, string Email, Guid? DepartmentId, IReadOnlySet<string> Roles, bool MustChangePassword)
{
    public const string DepartmentClaim = "pbm:dept";
    public const string MustChangeClaim = "pbm:mcp";

    public bool Has(string role) => Roles.Contains(role);
    public bool IsAdmin => Has(Data.Roles.Admin);
    public bool IsQuality => Has(Data.Roles.Quality);
    /// <summary>يرى كل الإجراءات بما فيها المسودات.</summary>
    public bool SeesAll => IsAdmin || IsQuality || Has(Data.Roles.Approver);

    public static AppUser From(User user) => new(
        user.Id, user.Name, user.Email, user.DepartmentId,
        user.Roles.Select(r => r.Role).ToHashSet(), user.MustChangePassword);

    public static AppUser FromPrincipal(ClaimsPrincipal principal)
    {
        var id = Guid.Parse(principal.FindFirstValue(ClaimTypes.NameIdentifier)!);
        var dept = principal.FindFirstValue(DepartmentClaim);
        return new AppUser(
            id,
            principal.FindFirstValue(ClaimTypes.Name) ?? "",
            principal.FindFirstValue(ClaimTypes.Email) ?? "",
            string.IsNullOrEmpty(dept) ? null : Guid.Parse(dept),
            principal.FindAll(ClaimTypes.Role).Select(c => c.Value).ToHashSet(),
            principal.HasClaim(MustChangeClaim, "1"));
    }

    public static ClaimsPrincipal ToPrincipal(User user, string scheme)
    {
        var claims = new List<Claim>
        {
            new(ClaimTypes.NameIdentifier, user.Id.ToString()),
            new(ClaimTypes.Name, user.Name),
            new(ClaimTypes.Email, user.Email),
        };
        if (user.DepartmentId is { } d) claims.Add(new Claim(DepartmentClaim, d.ToString()));
        if (user.MustChangePassword) claims.Add(new Claim(MustChangeClaim, "1"));
        claims.AddRange(user.Roles.Select(r => new Claim(ClaimTypes.Role, r.Role)));
        return new ClaimsPrincipal(new ClaimsIdentity(claims, scheme));
    }
}

public static class AppUserExtensions
{
    public static AppUser CurrentUser(this HttpContext context)
    {
        if (context.Items.TryGetValue(typeof(AppUser), out var cached) && cached is AppUser u) return u;
        if (context.User.Identity?.IsAuthenticated != true) throw new ApiException(401, "يلزم تسجيل الدخول", "unauthenticated");
        var user = AppUser.FromPrincipal(context.User);
        context.Items[typeof(AppUser)] = user;
        return user;
    }
}
