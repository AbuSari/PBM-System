using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Npgsql;
using Xunit;

namespace Pbm.Api.Tests;

/// <summary>
/// يشغّل الـ API على قاعدة PostgreSQL مؤقتة خاصة بكل صنف اختبار وتُحذف بعده.
/// الاتصال الأساسي من PBM_TEST_DB، وإلا قاعدة التطوير المحلية.
/// </summary>
public class ApiFactory : WebApplicationFactory<Program>, IAsyncLifetime
{
    public const string SetupToken = "test-setup-token";
    public const string AdminEmail = "admin@test.local";
    public const string AdminPassword = "Admin-Pass-123";
    private const string Origin = "http://localhost:5173";

    private static readonly string BaseConnection =
        Environment.GetEnvironmentVariable("PBM_TEST_DB") ?? "Host=localhost;Port=5432;Username=postgres;Password=devpass";

    public string DatabaseName { get; } = "pbm_test_" + Guid.NewGuid().ToString("N")[..12];
    public HttpClient Admin { get; private set; } = null!;

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");
        builder.UseSetting("ConnectionStrings:Default", $"{BaseConnection};Database={DatabaseName}");
        builder.UseSetting("App:SetupToken", SetupToken);
        builder.UseSetting("App:AllowedOrigins:0", Origin);
        builder.UseSetting("App:PublicUrl", Origin);
        builder.UseSetting("App:SecureCookies", "false");
        builder.UseSetting("App:AuthRateLimitPerMinute", "10000");
        builder.UseSetting("App:TrustedProxyHops", "0");
    }

    public HttpClient NewClient()
    {
        var client = CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true });
        client.DefaultRequestHeaders.Add("X-PBM-CSRF", "1");
        return client;
    }

    public async Task InitializeAsync()
    {
        Admin = NewClient();
        var res = await Admin.PostAsJsonAsync("/api/setup", new
        {
            token = SetupToken, orgName = "جهة الاختبار", name = "مدير النظام", email = AdminEmail, password = AdminPassword,
        });
        res.EnsureSuccessStatusCode();
    }

    async Task IAsyncLifetime.DisposeAsync()
    {
        await DisposeAsync();
        NpgsqlConnection.ClearAllPools();
        await using var conn = new NpgsqlConnection($"{BaseConnection};Database=postgres");
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand($"DROP DATABASE IF EXISTS \"{DatabaseName}\" WITH (FORCE)", conn);
        await cmd.ExecuteNonQueryAsync();
    }

    // ---------------- أدوات مساعدة ----------------

    private static readonly Random Rng = new();

    public static string RandomPrefix()
    {
        lock (Rng) return new string(Enumerable.Range(0, 5).Select(_ => (char)('A' + Rng.Next(26))).ToArray());
    }

    public async Task<Guid> CreateDepartment(string? name = null)
    {
        var res = await Admin.PostAsJsonAsync("/api/departments", new { name = name ?? "إدارة " + Guid.NewGuid().ToString("N")[..6], codePrefix = RandomPrefix() });
        var json = await res.Json();
        return json.GetProperty("id").GetGuid();
    }

    /// <summary>ينشئ مستخدماً (المدير) ثم يسجّل دخوله ويغيّر كلمة المرور المؤقتة.</summary>
    public async Task<(HttpClient client, Guid id)> CreateUser(string[] roles, Guid? departmentId = null, string? name = null)
    {
        var email = $"u{Guid.NewGuid():N}@test.local";
        const string temp = "Temp-Pass-123";
        var res = await Admin.PostAsJsonAsync("/api/users", new
        {
            name = name ?? "مستخدم " + string.Join("/", roles), email, departmentId, roles, password = temp,
        });
        var id = (await res.Json()).GetProperty("id").GetGuid();

        var client = NewClient();
        (await client.PostAsJsonAsync("/api/auth/login", new { email, password = temp })).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync("/api/auth/change-password", new { currentPassword = temp, newPassword = "Real-Pass-456" }))
            .EnsureSuccessStatusCode();
        return (client, id);
    }
}

public static class HttpExtensions
{
    public static async Task<JsonElement> Json(this HttpResponseMessage res)
    {
        var body = await res.Content.ReadAsStringAsync();
        if (!res.IsSuccessStatusCode)
            throw new HttpRequestException($"{(int)res.StatusCode} {res.RequestMessage?.Method} {res.RequestMessage?.RequestUri}: {body}");
        return JsonDocument.Parse(body).RootElement.Clone();
    }

    public static async Task<string?> ErrorCode(this HttpResponseMessage res)
    {
        var body = await res.Content.ReadAsStringAsync();
        try { return JsonDocument.Parse(body).RootElement.GetProperty("code").GetString(); }
        catch { return null; }
    }
}
