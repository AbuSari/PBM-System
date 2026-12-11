using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Pbm.Api.Data;
using Pbm.Api.Infrastructure;

namespace Pbm.Api.Services;

/// <summary>
/// تنبيهات داخل النظام (+ بريد إن كان مفعّلاً). التنبيه يُضاف لوحدة العمل، والبريد لا يُرسل
/// إلا بعد نجاح الحفظ عبر <see cref="DispatchEmails"/>.
/// </summary>
public class NotificationService(PbmDbContext db, EmailQueue queue, IMailer mailer, IOptions<AppOptions> options)
{
    private readonly List<EmailMessage> _pending = [];

    /// <param name="recipients">المستلمون (يُستبعد المستخدمون غير النشطين ومن نفّذ الإجراء).</param>
    public async Task NotifyAsync(IQueryable<User> recipients, Guid? exceptUserId, string title, string body, string link)
    {
        var users = await recipients
            .Where(u => u.IsActive && u.Id != exceptUserId)
            .Select(u => new { u.Id, u.Email, u.Name })
            .Distinct()
            .ToListAsync();

        foreach (var u in users)
        {
            db.Notifications.Add(new Notification { UserId = u.Id, Title = title, Body = body, Link = link });
            if (mailer.Enabled) _pending.Add(new EmailMessage(u.Email, title, RenderEmail(u.Name, title, body, link)));
        }
    }

    public void DispatchEmails()
    {
        foreach (var m in _pending) queue.Enqueue(m);
        _pending.Clear();
    }

    private string RenderEmail(string name, string title, string body, string link)
    {
        var url = options.Value.PublicUrl.TrimEnd('/') + link;
        static string e(string s) => WebUtility.HtmlEncode(s);
        return $"""
            <div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;font-size:15px;line-height:1.8;color:#1f2937">
              <p>مرحباً {e(name)}،</p>
              <p><strong>{e(title)}</strong></p>
              <p>{e(body)}</p>
              <p><a href="{e(url)}">فتح في نظام توثيق الإجراءات</a></p>
            </div>
            """;
    }
}
