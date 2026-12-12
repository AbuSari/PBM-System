using Microsoft.EntityFrameworkCore;
using Pbm.Api.Data;

namespace Pbm.Api.Services;

public record AppSettingsDto(string OrgName, int ApprovalLevels);

public class SettingsService(PbmDbContext db)
{
    public const string OrgNameKey = "org_name";
    public const string ApprovalLevelsKey = "approval_levels";
    public const string DefaultOrgName = "نظام توثيق الإجراءات";

    public async Task<AppSettingsDto> GetAsync()
    {
        var all = await db.Settings.AsNoTracking().ToDictionaryAsync(s => s.Key, s => s.Value);
        var org = all.GetValueOrDefault(OrgNameKey);
        // الافتراضي مستوى واحد؛ المستويان يُفعَّلان من الإعدادات.
        var levels = all.GetValueOrDefault(ApprovalLevelsKey) == "2" ? 2 : 1;
        return new AppSettingsDto(string.IsNullOrWhiteSpace(org) ? DefaultOrgName : org, levels);
    }

    /// <summary>يضيف التعديل إلى وحدة العمل؛ الحفظ على المستدعي.</summary>
    public async Task SetAsync(string key, string value)
    {
        var existing = await db.Settings.FindAsync(key);
        if (existing is null) db.Settings.Add(new AppSetting { Key = key, Value = value });
        else existing.Value = value;
    }
}
