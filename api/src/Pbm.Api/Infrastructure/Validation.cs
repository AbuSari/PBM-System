using System.Net.Mail;

namespace Pbm.Api.Infrastructure;

/// <summary>تحقق بسيط من المدخلات برسائل عربية.</summary>
public static class Validate
{
    public static string Required(string? value, string label, int max)
    {
        var v = value?.Trim() ?? "";
        if (v.Length == 0) throw ApiException.BadRequest($"حقل «{label}» مطلوب", "validation");
        if (v.Length > max) throw ApiException.BadRequest($"حقل «{label}» أطول من المسموح ({max} حرفاً)", "validation");
        return v;
    }

    public static string Optional(string? value, string label, int max)
    {
        var v = value?.Trim() ?? "";
        if (v.Length > max) throw ApiException.BadRequest($"حقل «{label}» أطول من المسموح ({max} حرفاً)", "validation");
        return v;
    }

    public static string Email(string? value)
    {
        var v = Required(value, "البريد الإلكتروني", 254).ToLowerInvariant();
        if (!MailAddress.TryCreate(v, out var parsed) || parsed.Address != v || !v.Contains('.'))
            throw ApiException.BadRequest("البريد الإلكتروني غير صالح", "validation");
        return v;
    }

    public const int MinPasswordLength = 10;

    public static string Password(string? value)
    {
        var v = value ?? "";
        if (v.Length < MinPasswordLength)
            throw ApiException.BadRequest($"كلمة المرور يجب ألا تقل عن {MinPasswordLength} أحرف", "weak_password");
        if (v.Length > 200) throw ApiException.BadRequest("كلمة المرور أطول من المسموح", "validation");
        if (!v.Any(char.IsLetter) || !v.Any(char.IsDigit))
            throw ApiException.BadRequest("كلمة المرور يجب أن تحتوي على حروف وأرقام", "weak_password");
        return v;
    }

    public static int Range(int value, string label, int min, int max)
    {
        if (value < min || value > max)
            throw ApiException.BadRequest($"قيمة «{label}» يجب أن تكون بين {min} و{max}", "validation");
        return value;
    }
}
