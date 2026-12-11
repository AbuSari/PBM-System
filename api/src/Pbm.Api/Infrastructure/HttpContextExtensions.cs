using Microsoft.Extensions.Options;

namespace Pbm.Api.Infrastructure;

public static class HttpContextExtensions
{
    /// <summary>
    /// عنوان العميل. كل وكيل موثوق يضيف عنوان من اتصل به إلى نهاية X-Forwarded-For، لذا يُؤخذ العنوان
    /// في الموضع TrustedProxyHops من اليمين؛ القيم الأقدم يمكن للعميل تزويرها فلا يُعتمد عليها.
    /// </summary>
    public static string? ClientIp(this HttpContext context)
    {
        var hops = context.RequestServices.GetService<IOptions<AppOptions>>()?.Value.TrustedProxyHops ?? 1;
        var forwarded = context.Request.Headers["X-Forwarded-For"].ToString();
        if (hops > 0 && !string.IsNullOrWhiteSpace(forwarded))
        {
            var parts = forwarded.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length > 0)
            {
                var candidate = parts[Math.Max(0, parts.Length - hops)];
                if (candidate.Length <= 64) return candidate;
            }
        }
        return context.Connection.RemoteIpAddress?.ToString();
    }
}
