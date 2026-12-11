using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Pbm.Api.Auth;
using Pbm.Api.Data;
using Pbm.Api.Endpoints;
using Pbm.Api.Infrastructure;
using Pbm.Api.Services;

var builder = WebApplication.CreateBuilder(args);

// Render (وغيرها) تمرّر المنفذ في PORT.
if (Environment.GetEnvironmentVariable("PORT") is { Length: > 0 } port)
    builder.WebHost.UseUrls($"http://0.0.0.0:{port}");

builder.Services.Configure<AppOptions>(builder.Configuration.GetSection("App"));
builder.Services.Configure<MailOptions>(builder.Configuration.GetSection("Mail"));

var connectionString = builder.Configuration.GetConnectionString("Default")
    ?? builder.Configuration["DATABASE_URL"]
    ?? throw new InvalidOperationException("ConnectionStrings:Default (or DATABASE_URL) is not configured.");
builder.Services.AddDbContext<PbmDbContext>(o => o.UseNpgsql(ConnectionStrings.Normalize(connectionString)));

builder.Services.AddHttpContextAccessor();
builder.Services.AddScoped<SessionService>();
builder.Services.AddScoped<AuditService>();
builder.Services.AddScoped<SettingsService>();
builder.Services.AddScoped<NotificationService>();
builder.Services.AddSingleton<IPasswordHasher<User>, PasswordHasher<User>>();

// البريد: Resend إن ضُبط المفتاح والمرسل، وإلا لا يُرسل شيء.
var mail = builder.Configuration.GetSection("Mail").Get<MailOptions>() ?? new MailOptions();
if (!string.IsNullOrWhiteSpace(mail.ResendApiKey) && !string.IsNullOrWhiteSpace(mail.From))
    builder.Services.AddHttpClient<IMailer, ResendMailer>(c => c.Timeout = TimeSpan.FromSeconds(15));
else
    builder.Services.AddSingleton<IMailer, NullMailer>();
builder.Services.AddSingleton<EmailQueue>();
builder.Services.AddHostedService<EmailDispatcher>();

builder.Services.AddAuthentication(SessionAuthenticationHandler.SchemeName)
    .AddScheme<AuthenticationSchemeOptions, SessionAuthenticationHandler>(SessionAuthenticationHandler.SchemeName, null);
builder.Services.AddAuthorizationBuilder()
    .AddPolicy(AdminEndpoints.AdminPolicy, p => p.RequireRole(Roles.Admin))
    .AddPolicy(AdminEndpoints.QualityPolicy, p => p.RequireRole(Roles.Admin, Roles.Quality));

builder.Services.AddPbmRateLimits();

var maxAttachment = builder.Configuration.GetSection("App").Get<AppOptions>()?.MaxAttachmentBytes ?? 5 * 1024 * 1024;
builder.Services.Configure<FormOptions>(o =>
{
    o.MultipartBodyLengthLimit = maxAttachment + 64 * 1024;
    o.ValueCountLimit = 20;
});
builder.WebHost.ConfigureKestrel(k => k.Limits.MaxRequestBodySize = maxAttachment + 256 * 1024);

var app = builder.Build();

var appOptions = app.Services.GetRequiredService<IOptions<AppOptions>>().Value;
if (appOptions.MigrateOnStartup)
{
    using var scope = app.Services.CreateScope();
    await scope.ServiceProvider.GetRequiredService<PbmDbContext>().Database.MigrateAsync();
}

app.UseApiErrorHandling();

// ترويسات أمان عامة: الردود بيانات خاصة لا تُخزَّن مؤقتاً.
app.Use(async (context, next) =>
{
    var h = context.Response.Headers;
    h.XContentTypeOptions = "nosniff";
    h["Referrer-Policy"] = "no-referrer";
    h.XFrameOptions = "DENY";
    if (context.Request.Path.StartsWithSegments("/api")) h.CacheControl = "no-store";
    await next();
});

app.UseRateLimiter();
app.UseMiddleware<CsrfMiddleware>();
app.UseAuthentication();

// من عليه تغيير كلمة المرور لا يصل إلا لمسارات الحساب.
app.Use(async (context, next) =>
{
    if (context.User.HasClaim(AppUser.MustChangeClaim, "1")
        && context.Request.Path.StartsWithSegments("/api")
        && !context.Request.Path.StartsWithSegments("/api/auth"))
        throw new ApiException(403, "يجب تغيير كلمة المرور قبل المتابعة", "must_change_password");
    await next();
});

app.UseAuthorization();

app.MapAuthEndpoints();
app.MapAdminEndpoints();
app.MapProcedureEndpoints();
app.MapVersionEndpoints();
app.MapHomeEndpoints();

app.Run();

public partial class Program;
