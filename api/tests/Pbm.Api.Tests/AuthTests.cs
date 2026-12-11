using System.Net;
using System.Net.Http.Json;
using Xunit;

namespace Pbm.Api.Tests;

public class AuthTests(ApiFactory api) : IClassFixture<ApiFactory>
{
    [Fact]
    public async Task Setup_runs_only_once()
    {
        var client = api.NewClient();
        var status = await (await client.GetAsync("/api/setup/status")).Json();
        Assert.False(status.GetProperty("required").GetBoolean());

        var again = await client.PostAsJsonAsync("/api/setup", new
        {
            token = ApiFactory.SetupToken, name = "x", email = "other@test.local", password = "Another-123",
        });
        Assert.Equal(HttpStatusCode.Conflict, again.StatusCode);
    }

    [Fact]
    public async Task Setup_rejects_wrong_token()
    {
        var res = await api.NewClient().PostAsJsonAsync("/api/setup", new
        {
            token = "wrong", name = "x", email = "x@test.local", password = "Another-123",
        });
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
    }

    [Fact]
    public async Task Unauthenticated_requests_get_401()
    {
        var res = await api.NewClient().GetAsync("/api/procedures");
        Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
    }

    [Fact]
    public async Task Mutations_require_csrf_header_and_allowed_origin()
    {
        var noHeader = api.CreateClient();
        var res = await noHeader.PostAsJsonAsync("/api/auth/login", new { email = ApiFactory.AdminEmail, password = ApiFactory.AdminPassword });
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);

        var badOrigin = api.NewClient();
        badOrigin.DefaultRequestHeaders.Add("Origin", "https://evil.example");
        res = await badOrigin.PostAsJsonAsync("/api/auth/login", new { email = ApiFactory.AdminEmail, password = ApiFactory.AdminPassword });
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);

        var goodOrigin = api.NewClient();
        goodOrigin.DefaultRequestHeaders.Add("Origin", "http://localhost:5173");
        res = await goodOrigin.PostAsJsonAsync("/api/auth/login", new { email = ApiFactory.AdminEmail, password = ApiFactory.AdminPassword });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
    }

    [Fact]
    public async Task Wrong_password_locks_account_after_five_attempts()
    {
        var (_, _) = await api.CreateUser(["viewer"]);
        // مستخدم جديد بكلمة مرور معروفة.
        var email = $"lock{Guid.NewGuid():N}@test.local";
        (await api.Admin.PostAsJsonAsync("/api/users", new { name = "قفل", email, roles = new[] { "viewer" }, password = "Temp-Pass-123" })).EnsureSuccessStatusCode();

        var client = api.NewClient();
        for (var i = 0; i < 5; i++)
        {
            var bad = await client.PostAsJsonAsync("/api/auth/login", new { email, password = "wrong-password-1" });
            Assert.Equal(HttpStatusCode.Unauthorized, bad.StatusCode);
        }
        var locked = await client.PostAsJsonAsync("/api/auth/login", new { email, password = "Temp-Pass-123" });
        Assert.Equal(HttpStatusCode.TooManyRequests, locked.StatusCode);
        Assert.Equal("locked", await locked.ErrorCode());
    }

    [Fact]
    public async Task New_user_must_change_password_first()
    {
        var email = $"mcp{Guid.NewGuid():N}@test.local";
        (await api.Admin.PostAsJsonAsync("/api/users", new { name = "جديد", email, roles = new[] { "viewer" }, password = "Temp-Pass-123" })).EnsureSuccessStatusCode();

        var client = api.NewClient();
        var me = await (await client.PostAsJsonAsync("/api/auth/login", new { email, password = "Temp-Pass-123" })).Json();
        Assert.True(me.GetProperty("mustChangePassword").GetBoolean());

        var blocked = await client.GetAsync("/api/procedures");
        Assert.Equal(HttpStatusCode.Forbidden, blocked.StatusCode);
        Assert.Equal("must_change_password", await blocked.ErrorCode());

        var weak = await client.PostAsJsonAsync("/api/auth/change-password", new { currentPassword = "Temp-Pass-123", newPassword = "short" });
        Assert.Equal(HttpStatusCode.BadRequest, weak.StatusCode);

        (await client.PostAsJsonAsync("/api/auth/change-password", new { currentPassword = "Temp-Pass-123", newPassword = "Better-Pass-789" }))
            .EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/procedures")).StatusCode);
    }

    [Fact]
    public async Task Logout_ends_session()
    {
        var (client, _) = await api.CreateUser(["viewer"]);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/auth/me")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsync("/api/auth/logout", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/auth/me")).StatusCode);
    }

    [Fact]
    public async Task Deactivated_user_loses_session()
    {
        var (client, id) = await api.CreateUser(["viewer"], name: "سيُعطّل");
        (await api.Admin.PutAsJsonAsync($"/api/users/{id}", new { name = "سيُعطّل", email = (await (await client.GetAsync("/api/auth/me")).Json()).GetProperty("email").GetString(), roles = new[] { "viewer" }, isActive = false }))
            .EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/auth/me")).StatusCode);
    }

    [Fact]
    public async Task Admin_cannot_demote_self()
    {
        var me = await (await api.Admin.GetAsync("/api/auth/me")).Json();
        var res = await api.Admin.PutAsJsonAsync($"/api/users/{me.GetProperty("id").GetGuid()}", new
        {
            name = "مدير النظام", email = ApiFactory.AdminEmail, roles = new[] { "viewer" }, isActive = true,
        });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
    }

    [Fact]
    public async Task Non_admin_cannot_manage_users()
    {
        var (client, _) = await api.CreateUser(["quality"]);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync("/api/users")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsJsonAsync("/api/departments", new { name = "x", codePrefix = "XX" })).StatusCode);
        // الجودة تدير التصنيفات.
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/categories", new { name = "تصنيف " + Guid.NewGuid().ToString("N")[..5] })).StatusCode);
    }
}
