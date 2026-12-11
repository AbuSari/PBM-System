using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Options;

namespace Pbm.Api.Infrastructure;

public static class RateLimits
{
    public const string Auth = "auth";

    public static IServiceCollection AddPbmRateLimits(this IServiceCollection services) =>
        services.AddRateLimiter(o =>
        {
            o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            // حد عام لكل عنوان IP.
            o.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(ctx =>
                RateLimitPartition.GetFixedWindowLimiter(ctx.ClientIp() ?? "unknown", _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 1200,
                    Window = TimeSpan.FromMinutes(1),
                }));
            // حد صارم لتسجيل الدخول والتهيئة وتغيير كلمة المرور.
            o.AddPolicy(Auth, ctx =>
                RateLimitPartition.GetFixedWindowLimiter(ctx.ClientIp() ?? "unknown", _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = ctx.RequestServices.GetRequiredService<IOptions<AppOptions>>().Value.AuthRateLimitPerMinute,
                    Window = TimeSpan.FromMinutes(1),
                }));
        });
}
