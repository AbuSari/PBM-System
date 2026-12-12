using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Xunit;

namespace Pbm.Api.Tests;

/// <summary>دورة المستويين: تُفعَّل في الإعدادات لأن الافتراضي مستوى واحد.</summary>
public class WorkflowTests(ApiFactory api) : IClassFixture<ApiFactory>, IAsyncLifetime
{
    public async Task InitializeAsync() =>
        (await api.Admin.PutAsJsonAsync("/api/settings", new { orgName = "جهة الاختبار", approvalLevels = 2 })).EnsureSuccessStatusCode();

    public Task DisposeAsync() => Task.CompletedTask;

    private sealed record Team(Guid Dept, HttpClient Author, Guid AuthorId, HttpClient Reviewer, HttpClient Approver, HttpClient Viewer);

    private async Task<Team> NewTeam()
    {
        var dept = await api.CreateDepartment();
        var (author, authorId) = await api.CreateUser(["author"], dept, "محرر");
        var (reviewer, _) = await api.CreateUser(["reviewer"], dept, "مراجع");
        var (approver, _) = await api.CreateUser(["approver"], name: "معتمد");
        var (viewer, _) = await api.CreateUser(["viewer"], name: "قارئ");
        return new Team(dept, author, authorId, reviewer, approver, viewer);
    }

    private static async Task<(Guid procedureId, Guid versionId, string code)> CreateProcedure(HttpClient client, Guid dept, string title = "إجراء صرف المستحقات")
    {
        var json = await (await client.PostAsJsonAsync("/api/procedures", new { title, departmentId = dept })).Json();
        return (json.GetProperty("id").GetGuid(), json.GetProperty("versionId").GetGuid(), json.GetProperty("code").GetString()!);
    }

    private static async Task<JsonElement> GetVersion(HttpClient client, Guid versionId) =>
        await (await client.GetAsync($"/api/versions/{versionId}")).Json();

    private static async Task<uint> RowVersion(HttpClient client, Guid versionId) =>
        (await GetVersion(client, versionId)).GetProperty("rowVersion").GetUInt32();

    private static async Task FillDraft(HttpClient client, Guid versionId, string purpose = "تنظيم صرف المستحقات المالية للموظفين", string? changeSummary = null)
    {
        var rv = await RowVersion(client, versionId);
        (await client.PutAsJsonAsync($"/api/versions/{versionId}", new
        {
            rowVersion = rv,
            title = "إجراء صرف المستحقات",
            purpose,
            scope = "جميع إدارات الجهة",
            changeSummary,
            steps = new[]
            {
                new { title = "استلام الطلب", description = "يستلم الموظف المختص الطلب", responsible = "أخصائي الموارد", duration = "يوم", inputs = "نموذج الطلب", outputs = "" },
                new { title = "التدقيق", description = "", responsible = "المدقق", duration = "", inputs = "", outputs = "طلب مدقق" },
            },
        })).EnsureSuccessStatusCode();
    }

    private static Task<HttpResponseMessage> Decide(HttpClient client, Guid versionId, string stage, string decision, uint rowVersion, string? comment = null) =>
        client.PostAsJsonAsync($"/api/versions/{versionId}/{stage}", new { decision, comment, rowVersion });

    [Fact]
    public async Task Full_two_level_lifecycle_publishes_procedure()
    {
        var t = await NewTeam();
        var (pid, vid, code) = await CreateProcedure(t.Author, t.Dept);
        Assert.Matches("^[A-Z]{5}-PR-001$", code);

        // القارئ لا يرى المسودة.
        Assert.Equal(HttpStatusCode.NotFound, (await t.Viewer.GetAsync($"/api/procedures/{pid}")).StatusCode);

        // الإرسال قبل الإكمال مرفوض.
        var incomplete = await t.Author.PostAsJsonAsync($"/api/versions/{vid}/submit", new { });
        Assert.Equal("incomplete", await incomplete.ErrorCode());

        await FillDraft(t.Author, vid);
        (await t.Author.PostAsJsonAsync($"/api/versions/{vid}/submit", new { })).EnsureSuccessStatusCode();
        Assert.Equal("in_review", (await GetVersion(t.Author, vid)).GetProperty("status").GetString());

        // المراجع تلقى تنبيهاً.
        var notes = await (await t.Reviewer.GetAsync("/api/notifications")).Json();
        Assert.True(notes.GetProperty("unreadCount").GetInt32() >= 1);

        // المحرر لا يراجع، ولا يُقبل الإرجاع بلا سبب.
        var rv = await RowVersion(t.Reviewer, vid);
        Assert.Equal(HttpStatusCode.Forbidden, (await Decide(t.Author, vid, "review", "approve", rv)).StatusCode);
        Assert.Equal("comment_required", await (await Decide(t.Reviewer, vid, "review", "reject", rv)).ErrorCode());

        // إرجاع ثم إعادة إرسال.
        (await Decide(t.Reviewer, vid, "review", "reject", rv, "أضف المدة لكل خطوة")).EnsureSuccessStatusCode();
        Assert.Equal("draft", (await GetVersion(t.Author, vid)).GetProperty("status").GetString());
        (await t.Author.PostAsJsonAsync($"/api/versions/{vid}/submit", new { })).EnsureSuccessStatusCode();

        rv = await RowVersion(t.Reviewer, vid);
        (await Decide(t.Reviewer, vid, "review", "approve", rv)).EnsureSuccessStatusCode();

        // المعتمِد برمز إصدار قديم ← تعارض.
        var stale = await Decide(t.Approver, vid, "approve", "approve", rv);
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);

        // لوحة المعتمِد تعرض المهمة.
        var dash = await (await t.Approver.GetAsync("/api/dashboard")).Json();
        Assert.Contains(dash.GetProperty("tasks").EnumerateArray(), x => x.GetProperty("versionId").GetGuid() == vid);

        rv = await RowVersion(t.Approver, vid);
        (await Decide(t.Approver, vid, "approve", "approve", rv)).EnsureSuccessStatusCode();

        var proc = await (await t.Viewer.GetAsync($"/api/procedures/{pid}")).Json();
        Assert.Equal("published", proc.GetProperty("status").GetString());
        Assert.Equal(vid, proc.GetProperty("currentVersionId").GetGuid());
        Assert.NotEqual(JsonValueKind.Null, proc.GetProperty("nextReviewAt").ValueKind);

        var history = (await GetVersion(t.Author, vid)).GetProperty("approvals");
        Assert.Equal(5, history.GetArrayLength()); // إرسال، إرجاع، إرسال، مراجعة، اعتماد

        // البحث النصي في محتوى الإصدار المنشور.
        var search = await (await t.Viewer.GetAsync("/api/procedures?q=" + Uri.EscapeDataString("المستحقات المالية"))).Json();
        Assert.Contains(search.GetProperty("items").EnumerateArray(), x => x.GetProperty("id").GetGuid() == pid);
    }

    [Fact]
    public async Task New_draft_from_published_supersedes_on_publish()
    {
        var t = await NewTeam();
        var (pid, v1, _) = await CreateProcedure(t.Author, t.Dept);
        await Publish(t, v1);

        var draft = await (await t.Author.PostAsJsonAsync($"/api/procedures/{pid}/drafts", new { })).Json();
        var v2 = draft.GetProperty("versionId").GetGuid();
        var copy = await GetVersion(t.Author, v2);
        Assert.Equal(2, copy.GetProperty("versionNo").GetInt32());
        Assert.Equal(2, copy.GetProperty("steps").GetArrayLength());

        // لا يُسمح بمسودتين في نفس الوقت.
        Assert.Equal(HttpStatusCode.Conflict, (await t.Author.PostAsJsonAsync($"/api/procedures/{pid}/drafts", new { })).StatusCode);

        // الإصدار الثاني يتطلب ملخص التغيير.
        var noSummary = await t.Author.PostAsJsonAsync($"/api/versions/{v2}/submit", new { });
        Assert.Equal("incomplete", await noSummary.ErrorCode());

        await FillDraft(t.Author, v2, changeSummary: "تحديث المدد الزمنية");
        await Publish(t, v2, fill: false);

        Assert.Equal("superseded", (await GetVersion(t.Viewer, v1)).GetProperty("status").GetString());
        var proc = await (await t.Viewer.GetAsync($"/api/procedures/{pid}")).Json();
        Assert.Equal(v2, proc.GetProperty("currentVersionId").GetGuid());
        Assert.Equal(2, proc.GetProperty("versions").GetArrayLength());
    }

    private async Task Publish(Team t, Guid vid, bool fill = true)
    {
        if (fill) await FillDraft(t.Author, vid);
        (await t.Author.PostAsJsonAsync($"/api/versions/{vid}/submit", new { })).EnsureSuccessStatusCode();
        (await Decide(t.Reviewer, vid, "review", "approve", await RowVersion(t.Reviewer, vid))).EnsureSuccessStatusCode();
        (await Decide(t.Approver, vid, "approve", "approve", await RowVersion(t.Approver, vid))).EnsureSuccessStatusCode();
    }

    [Fact]
    public async Task Creator_cannot_approve_own_version()
    {
        var dept = await api.CreateDepartment();
        var (quality, _) = await api.CreateUser(["quality"], name: "جودة");
        var (_, vid, _) = await CreateProcedure(quality, dept);
        await FillDraft(quality, vid);
        (await quality.PostAsJsonAsync($"/api/versions/{vid}/submit", new { })).EnsureSuccessStatusCode();
        var rv = await RowVersion(quality, vid);
        Assert.Equal(HttpStatusCode.Forbidden, (await Decide(quality, vid, "review", "approve", rv)).StatusCode);
    }

    [Fact]
    public async Task Stale_draft_edit_is_rejected()
    {
        var t = await NewTeam();
        var (_, vid, _) = await CreateProcedure(t.Author, t.Dept);
        var rv = await RowVersion(t.Author, vid);
        await FillDraft(t.Author, vid);
        var res = await t.Author.PutAsJsonAsync($"/api/versions/{vid}", new { rowVersion = rv, title = "قديم", steps = Array.Empty<object>() });
        Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);
        Assert.Equal("concurrency", await res.ErrorCode());
        // لم تُفقد الخطوات.
        Assert.Equal(2, (await GetVersion(t.Author, vid)).GetProperty("steps").GetArrayLength());
    }

    [Fact]
    public async Task Department_scope_is_enforced()
    {
        var t = await NewTeam();
        var otherDept = await api.CreateDepartment();
        Assert.Equal(HttpStatusCode.Forbidden, (await t.Author.PostAsJsonAsync("/api/procedures", new { title = "x", departmentId = otherDept })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await t.Viewer.PostAsJsonAsync("/api/procedures", new { title = "x", departmentId = t.Dept })).StatusCode);

        // مراجع إدارة أخرى لا يرى المسودة.
        var (_, vid, _) = await CreateProcedure(t.Author, t.Dept);
        var (otherReviewer, _) = await api.CreateUser(["reviewer"], otherDept);
        Assert.Equal(HttpStatusCode.NotFound, (await otherReviewer.GetAsync($"/api/versions/{vid}")).StatusCode);
    }

    [Fact]
    public async Task Deleting_only_draft_removes_unpublished_procedure()
    {
        var t = await NewTeam();
        var (pid, vid, _) = await CreateProcedure(t.Author, t.Dept);
        var res = await (await t.Author.DeleteAsync($"/api/versions/{vid}")).Json();
        Assert.True(res.GetProperty("procedureDeleted").GetBoolean());
        Assert.Equal(HttpStatusCode.NotFound, (await api.Admin.GetAsync($"/api/procedures/{pid}")).StatusCode);
    }

    [Fact]
    public async Task Withdraw_returns_to_draft()
    {
        var t = await NewTeam();
        var (_, vid, _) = await CreateProcedure(t.Author, t.Dept);
        await FillDraft(t.Author, vid);
        (await t.Author.PostAsJsonAsync($"/api/versions/{vid}/submit", new { })).EnsureSuccessStatusCode();
        (await t.Author.PostAsJsonAsync($"/api/versions/{vid}/withdraw", new { })).EnsureSuccessStatusCode();
        Assert.Equal("draft", (await GetVersion(t.Author, vid)).GetProperty("status").GetString());
    }

    [Fact]
    public async Task Archived_procedure_is_hidden_from_viewers()
    {
        var t = await NewTeam();
        var (pid, vid, _) = await CreateProcedure(t.Author, t.Dept);
        await Publish(t, vid);
        Assert.Equal(HttpStatusCode.Forbidden, (await t.Author.PostAsync($"/api/procedures/{pid}/archive", null)).StatusCode);
        (await api.Admin.PostAsync($"/api/procedures/{pid}/archive", null)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.NotFound, (await t.Viewer.GetAsync($"/api/procedures/{pid}")).StatusCode);
        (await api.Admin.PostAsync($"/api/procedures/{pid}/restore", null)).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.OK, (await t.Viewer.GetAsync($"/api/procedures/{pid}")).StatusCode);
    }
}

/// <summary>الوضع الافتراضي: مستوى اعتماد واحد، في قاعدة منفصلة حتى لا يتأثر بإعداد المستويين.</summary>
public class SingleLevelTests(ApiFactory api) : IClassFixture<ApiFactory>
{
    private static async Task<uint> RowVersion(HttpClient client, Guid vid) =>
        (await (await client.GetAsync($"/api/versions/{vid}")).Json()).GetProperty("rowVersion").GetUInt32();

    /// <summary>ينشئ إجراءً مكتملاً ويرسله، ويعيد معرّف الإصدار وحالته بعد الإرسال.</summary>
    private static async Task<(Guid procedureId, Guid versionId, string status)> CreateAndSubmit(HttpClient author, Guid dept)
    {
        var created = await (await author.PostAsJsonAsync("/api/procedures", new { title = "إجراء", departmentId = dept })).Json();
        var pid = created.GetProperty("id").GetGuid();
        var vid = created.GetProperty("versionId").GetGuid();
        (await author.PutAsJsonAsync($"/api/versions/{vid}", new
        {
            rowVersion = await RowVersion(author, vid), title = "إجراء", purpose = "غرض", scope = "نطاق", steps = new[] { new { title = "خطوة" } },
        })).EnsureSuccessStatusCode();
        var res = await (await author.PostAsJsonAsync($"/api/versions/{vid}/submit", new { })).Json();
        return (pid, vid, res.GetProperty("status").GetString()!);
    }

    private static Task<HttpResponseMessage> Approve(HttpClient client, Guid vid, uint rowVersion) =>
        client.PostAsJsonAsync($"/api/versions/{vid}/approve", new { decision = "approve", rowVersion });

    [Fact]
    public async Task One_level_is_the_default_and_skips_review()
    {
        var me = await (await api.Admin.GetAsync("/api/auth/me")).Json();
        Assert.Equal(1, me.GetProperty("settings").GetProperty("approvalLevels").GetInt32());

        var dept = await api.CreateDepartment();
        var (author, _) = await api.CreateUser(["author"], dept);
        var (_, _, status) = await CreateAndSubmit(author, dept);
        Assert.Equal("pending_approval", status);
    }

    [Fact]
    public async Task Department_manager_approves_own_department_and_publishes()
    {
        var dept = await api.CreateDepartment();
        var (author, _) = await api.CreateUser(["author"], dept);
        var (manager, _) = await api.CreateUser(["reviewer"], dept, "مدير الإدارة");
        var (pid, vid, _) = await CreateAndSubmit(author, dept);

        var dashboard = await (await manager.GetAsync("/api/dashboard")).Json();
        Assert.Contains(dashboard.GetProperty("tasks").EnumerateArray(),
            t => t.GetProperty("versionId").GetGuid() == vid && t.GetProperty("action").GetString() == "approve");
        var version = await (await manager.GetAsync($"/api/versions/{vid}")).Json();
        Assert.True(version.GetProperty("permissions").GetProperty("canApprove").GetBoolean());
        Assert.False(version.GetProperty("permissions").GetProperty("canReview").GetBoolean());

        (await Approve(manager, vid, await RowVersion(manager, vid))).EnsureSuccessStatusCode();
        var procedure = await (await author.GetAsync($"/api/procedures/{pid}")).Json();
        Assert.Equal("published", procedure.GetProperty("status").GetString());
    }

    [Fact]
    public async Task Other_department_manager_cannot_approve()
    {
        var dept = await api.CreateDepartment();
        var otherDept = await api.CreateDepartment();
        var (author, _) = await api.CreateUser(["author"], dept);
        var (otherManager, _) = await api.CreateUser(["reviewer"], otherDept);
        var (_, vid, _) = await CreateAndSubmit(author, dept);

        // لا يرى مسودات إدارة أخرى أصلاً.
        Assert.Equal(HttpStatusCode.NotFound, (await Approve(otherManager, vid, await RowVersion(author, vid))).StatusCode);
        var dashboard = await (await otherManager.GetAsync("/api/dashboard")).Json();
        Assert.DoesNotContain(dashboard.GetProperty("tasks").EnumerateArray(), t => t.GetProperty("versionId").GetGuid() == vid);
    }

    [Fact]
    public async Task Manager_cannot_approve_own_version_but_quality_can()
    {
        var dept = await api.CreateDepartment();
        var (manager, _) = await api.CreateUser(["author", "reviewer"], dept, "مدير يكتب");
        var (quality, _) = await api.CreateUser(["quality"], name: "جودة");
        var (_, vid, _) = await CreateAndSubmit(manager, dept);

        Assert.Equal(HttpStatusCode.Forbidden, (await Approve(manager, vid, await RowVersion(manager, vid))).StatusCode);
        (await Approve(quality, vid, await RowVersion(quality, vid))).EnsureSuccessStatusCode();
    }
}
