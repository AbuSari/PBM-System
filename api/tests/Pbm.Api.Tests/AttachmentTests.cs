using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using Xunit;

namespace Pbm.Api.Tests;

public class AttachmentTests(ApiFactory api) : IClassFixture<ApiFactory>
{
    private static MultipartFormDataContent File(string name, byte[] data, string kind = "form")
    {
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(data);
        file.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        form.Add(file, "file", name);
        form.Add(new StringContent(kind), "kind");
        return form;
    }

    private static readonly byte[] Pdf = Encoding.ASCII.GetBytes("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");

    [Fact]
    public async Task Upload_validates_type_signature_and_permissions()
    {
        var dept = await api.CreateDepartment();
        var (author, _) = await api.CreateUser(["author"], dept);
        var (viewer, _) = await api.CreateUser(["viewer"]);
        var vid = (await (await author.PostAsJsonAsync("/api/procedures", new { title = "إجراء", departmentId = dept })).Json())
            .GetProperty("versionId").GetGuid();

        var exe = await author.PostAsync($"/api/versions/{vid}/attachments", File("tool.exe", [0x4D, 0x5A, 0, 0]));
        Assert.Equal("file_type", await exe.ErrorCode());

        var fake = await author.PostAsync($"/api/versions/{vid}/attachments", File("fake.pdf", Encoding.ASCII.GetBytes("<html>")));
        Assert.Equal("file_signature", await fake.ErrorCode());

        var big = new byte[5 * 1024 * 1024 + 10];
        Pdf.CopyTo(big, 0);
        var tooBig = await author.PostAsync($"/api/versions/{vid}/attachments", File("big.pdf", big));
        Assert.Equal(HttpStatusCode.BadRequest, tooBig.StatusCode);

        var ok = await (await author.PostAsync($"/api/versions/{vid}/attachments", File("../../نموذج طلب.pdf", Pdf))).Json();
        Assert.Equal("نموذج طلب.pdf", ok.GetProperty("fileName").GetString());
        var attachmentId = ok.GetProperty("id").GetGuid();

        // القارئ لا يصل لمرفق مسودة.
        Assert.Equal(HttpStatusCode.NotFound, (await viewer.GetAsync($"/api/attachments/{attachmentId}")).StatusCode);

        var download = await author.GetAsync($"/api/attachments/{attachmentId}");
        Assert.Equal(HttpStatusCode.OK, download.StatusCode);
        Assert.Equal("application/pdf", download.Content.Headers.ContentType?.MediaType);
        Assert.Equal("nosniff", download.Headers.GetValues("X-Content-Type-Options").Single());
        Assert.Equal(Pdf, await download.Content.ReadAsByteArrayAsync());

        Assert.Equal(HttpStatusCode.NotFound, (await viewer.DeleteAsync($"/api/attachments/{attachmentId}")).StatusCode);
        (await author.DeleteAsync($"/api/attachments/{attachmentId}")).EnsureSuccessStatusCode();
        Assert.Equal(0, (await (await author.GetAsync($"/api/versions/{vid}")).Json()).GetProperty("attachments").GetArrayLength());
    }
}
