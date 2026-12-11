using Microsoft.Extensions.Options;

namespace Pbm.Api.Infrastructure;

/// <summary>
/// حماية CSRF للطلبات المعدِّلة: ترويسة مخصّصة إلزامية (لا يمكن إرسالها من موقع آخر دون CORS)
/// + التحقق من ترويسة Origin إن وُجدت مقابل الأصول المسموح بها.
/// </summary>
public class CsrfMiddleware(RequestDelegate next, IOptions<AppOptions> options)
{
    public const string HeaderName = "X-PBM-CSRF";
    private readonly HashSet<string> _allowed = options.Value.AllowedOrigins
        .Select(o => o.Trim().TrimEnd('/'))
        .Where(o => o.Length > 0)
        .ToHashSet(StringComparer.OrdinalIgnoreCase);

    public async Task InvokeAsync(HttpContext context)
    {
        var method = context.Request.Method;
        var unsafeMethod = !(HttpMethods.IsGet(method) || HttpMethods.IsHead(method) || HttpMethods.IsOptions(method));
        if (unsafeMethod && context.Request.Path.StartsWithSegments("/api"))
        {
            if (context.Request.Headers[HeaderName] != "1")
                throw ApiException.Forbidden("طلب مرفوض: ترويسة الحماية مفقودة");

            var origin = context.Request.Headers.Origin.ToString();
            if (!string.IsNullOrEmpty(origin) && !_allowed.Contains(origin.TrimEnd('/')))
                throw ApiException.Forbidden("طلب مرفوض: مصدر غير مسموح");
        }
        await next(context);
    }
}
