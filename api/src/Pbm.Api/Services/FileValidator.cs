using Pbm.Api.Infrastructure;

namespace Pbm.Api.Services;

/// <summary>التحقق من المرفقات: امتداد مسموح + توقيع الملف الفعلي يطابق الامتداد + الحجم.</summary>
public static class FileValidator
{
    private static readonly byte[] Pdf = "%PDF"u8.ToArray();
    private static readonly byte[] Zip = [0x50, 0x4B, 0x03, 0x04];
    private static readonly byte[] Ole = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
    private static readonly byte[] Png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
    private static readonly byte[] Jpg = [0xFF, 0xD8, 0xFF];

    public static readonly IReadOnlyDictionary<string, string> ContentTypes = new Dictionary<string, string>
    {
        ["pdf"] = "application/pdf",
        ["doc"] = "application/msword",
        ["docx"] = "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ["xls"] = "application/vnd.ms-excel",
        ["xlsx"] = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ["ppt"] = "application/vnd.ms-powerpoint",
        ["pptx"] = "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        ["png"] = "image/png",
        ["jpg"] = "image/jpeg",
        ["jpeg"] = "image/jpeg",
        ["txt"] = "text/plain; charset=utf-8",
        ["csv"] = "text/csv; charset=utf-8",
    };

    public static string Extension(string fileName) =>
        Path.GetExtension(fileName).TrimStart('.').ToLowerInvariant();

    /// <summary>اسم آمن للعرض والتنزيل: بلا مسار ولا محارف تحكم، وبطول محدود.</summary>
    public static string SafeFileName(string fileName)
    {
        var name = Path.GetFileName(fileName.Replace('\\', '/'));
        name = new string(name.Where(c => !char.IsControl(c) && c is not ('"' or '/' or '\\')).ToArray()).Trim();
        if (name.Length > 200)
        {
            var ext = Path.GetExtension(name);
            name = name[..(200 - ext.Length)] + ext;
        }
        return name;
    }

    /// <returns>نوع المحتوى الموحّد للملف.</returns>
    public static string Validate(string fileName, ReadOnlySpan<byte> data, long maxBytes)
    {
        var ext = Extension(fileName);
        if (!ContentTypes.TryGetValue(ext, out var contentType))
            throw ApiException.BadRequest("نوع الملف غير مسموح. المسموح: " + string.Join("، ", ContentTypes.Keys), "file_type");
        if (data.Length == 0) throw ApiException.BadRequest("الملف فارغ", "file_empty");
        if (data.Length > maxBytes)
            throw ApiException.BadRequest($"حجم الملف يتجاوز الحد المسموح ({maxBytes / 1024 / 1024} ميجابايت)", "file_size");

        var ok = ext switch
        {
            "pdf" => data.StartsWith(Pdf),
            "docx" or "xlsx" or "pptx" => data.StartsWith(Zip),
            "doc" or "xls" or "ppt" => data.StartsWith(Ole),
            "png" => data.StartsWith(Png),
            "jpg" or "jpeg" => data.StartsWith(Jpg),
            "txt" or "csv" => !data[..Math.Min(data.Length, 8192)].Contains((byte)0),
            _ => false,
        };
        if (!ok) throw ApiException.BadRequest("محتوى الملف لا يطابق امتداده", "file_signature");
        return contentType;
    }
}
