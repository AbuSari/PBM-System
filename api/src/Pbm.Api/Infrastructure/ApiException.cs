using System.Text.Json;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Pbm.Api.Infrastructure;

/// <summary>خطأ يُعاد للمستخدم برسالة عربية ورمز حالة HTTP.</summary>
public class ApiException(int status, string message, string? code = null) : Exception(message)
{
    public int Status { get; } = status;
    public string? Code { get; } = code;

    public static ApiException BadRequest(string message, string? code = null) => new(400, message, code);
    public static ApiException Forbidden(string message = "لا تملك صلاحية تنفيذ هذا الإجراء") => new(403, message, "forbidden");
    public static ApiException NotFound(string message = "العنصر غير موجود") => new(404, message, "not_found");
    public static ApiException Conflict(string message, string? code = null) => new(409, message, code);
}

public static class ErrorHandling
{
    public static void UseApiErrorHandling(this WebApplication app)
    {
        app.UseExceptionHandler(errorApp => errorApp.Run(async context =>
        {
            var error = context.Features.Get<IExceptionHandlerFeature>()?.Error;
            var (status, message, code) = error switch
            {
                ApiException api => (api.Status, api.Message, api.Code),
                BadHttpRequestException bad => (bad.StatusCode, "الطلب غير صالح", "bad_request"),
                JsonException => (400, "صيغة البيانات غير صالحة", "bad_json"),
                DbUpdateConcurrencyException => (409, "عدّل مستخدم آخر هذا العنصر قبلك؛ حدّث الصفحة ثم أعد المحاولة", "concurrency"),
                DbUpdateException { InnerException: PostgresException { SqlState: PostgresErrorCodes.UniqueViolation } } =>
                    (409, "القيمة مستخدمة مسبقاً", "duplicate"),
                DbUpdateException { InnerException: PostgresException { SqlState: PostgresErrorCodes.ForeignKeyViolation } } =>
                    (409, "لا يمكن الحذف لارتباطه بعناصر أخرى", "in_use"),
                _ => (500, "حدث خطأ غير متوقع، حاول مرة أخرى", "server_error"),
            };
            if (status >= 500)
            {
                var logger = context.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Pbm.Errors");
                logger.LogError(error, "Unhandled error on {Method} {Path}", context.Request.Method, context.Request.Path);
            }
            context.Response.StatusCode = status;
            await context.Response.WriteAsJsonAsync(new { error = message, code });
        }));

        // 404 لمسارات /api غير المعروفة بصيغة JSON موحّدة.
        app.UseStatusCodePages(async ctx =>
        {
            var res = ctx.HttpContext.Response;
            if (res.HasStarted || res.ContentLength > 0 || !string.IsNullOrEmpty(res.ContentType)) return;
            var message = res.StatusCode switch
            {
                404 => "المسار غير موجود",
                405 => "الطريقة غير مسموحة",
                429 => "طلبات كثيرة، انتظر قليلاً ثم حاول مرة أخرى",
                _ => "تعذّر تنفيذ الطلب",
            };
            await res.WriteAsJsonAsync(new { error = message, code = res.StatusCode.ToString() });
        });
    }
}
