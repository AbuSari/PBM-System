namespace Pbm.Api.Infrastructure;

/// <summary>إعدادات التطبيق من قسم "App" (أو متغيرات البيئة App__*).</summary>
public class AppOptions
{
    /// <summary>الأصول المسموح لها بالطلبات المعدِّلة، مثل https://pbm.lensstocks.app.</summary>
    public string[] AllowedOrigins { get; set; } = [];
    /// <summary>الرابط العام للواجهة، يُستخدم في روابط البريد.</summary>
    public string PublicUrl { get; set; } = "";
    /// <summary>رمز التهيئة لإنشاء أول مدير نظام. فارغ = التهيئة معطلة.</summary>
    public string SetupToken { get; set; } = "";
    public bool SecureCookies { get; set; } = true;
    public int SessionIdleMinutes { get; set; } = 30;
    public int SessionAbsoluteHours { get; set; } = 12;
    public int MaxFailedLogins { get; set; } = 5;
    public int LockoutMinutes { get; set; } = 15;
    public bool MigrateOnStartup { get; set; } = true;
    public long MaxAttachmentBytes { get; set; } = 5 * 1024 * 1024;
    /// <summary>
    /// عدد الوكلاء الموثوقين أمام التطبيق الذين يضيفون عنوان العميل إلى X-Forwarded-For
    /// (Render وحده = 1، عبر Netlify ثم Render = 2). يُقرأ عنوان العميل من هذا الموضع من اليمين
    /// حتى لا يستطيع العميل تزويره بإرسال الترويسة بنفسه.
    /// </summary>
    public int TrustedProxyHops { get; set; } = 1;
    /// <summary>الحد الأقصى لمحاولات الدخول/التهيئة لكل عنوان في الدقيقة.</summary>
    public int AuthRateLimitPerMinute { get; set; } = 10;
}

public class MailOptions
{
    public string ResendApiKey { get; set; } = "";
    public string From { get; set; } = "";
}
