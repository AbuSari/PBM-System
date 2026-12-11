using System.Text.Json;
using Pbm.Api.Auth;
using Pbm.Api.Data;
using Pbm.Api.Infrastructure;

namespace Pbm.Api.Services;

/// <summary>سجل التدقيق: يُضاف القيد إلى نفس وحدة العمل فيُحفظ مع التغيير نفسه أو لا يُحفظ.</summary>
public class AuditService(PbmDbContext db, IHttpContextAccessor accessor)
{
    public void Add(string action, string entityType, object? entityId, object? details = null, AppUser? actor = null)
    {
        var context = accessor.HttpContext;
        if (actor is null && context?.User.Identity?.IsAuthenticated == true) actor = context.CurrentUser();
        db.AuditLogs.Add(new AuditLog
        {
            ActorId = actor?.Id,
            ActorName = actor?.Name,
            Action = action,
            EntityType = entityType,
            EntityId = entityId?.ToString(),
            Details = details is null ? null : JsonSerializer.Serialize(details, JsonSerializerOptions.Web),
            Ip = context?.ClientIp(),
        });
    }
}
