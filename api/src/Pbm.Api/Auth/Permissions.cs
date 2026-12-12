using Pbm.Api.Data;

namespace Pbm.Api.Auth;

/// <summary>قواعد الصلاحيات (الدور + نطاق الإدارة) كما في وثيقة التصميم، القسم 3.</summary>
public static class Permissions
{
    private static bool InDept(AppUser u, Guid deptId) => u.DepartmentId == deptId;

    /// <summary>رؤية المسودات والإصدارات قيد الاعتماد.</summary>
    public static bool CanViewDrafts(AppUser u, Procedure p) =>
        u.SeesAll
        || p.OwnerId == u.Id
        || (InDept(u, p.DepartmentId) && (u.Has(Roles.Author) || u.Has(Roles.Reviewer)));

    public static bool CanViewProcedure(AppUser u, Procedure p) => p.Status switch
    {
        ProcedureStatus.Published => true,
        ProcedureStatus.Archived => u.IsAdmin || u.IsQuality || CanViewDrafts(u, p),
        _ => CanViewDrafts(u, p),
    };

    public static bool CanViewVersion(AppUser u, Procedure p, ProcedureVersion v) =>
        CanViewProcedure(u, p) && (v.Status is VersionStatus.Published or VersionStatus.Superseded || CanViewDrafts(u, p));

    public static bool CanCreateIn(AppUser u, Guid departmentId) =>
        u.IsAdmin || u.IsQuality || (u.Has(Roles.Author) && InDept(u, departmentId));

    /// <summary>تعديل بيانات الإجراء ومسوداته.</summary>
    public static bool CanEdit(AppUser u, Procedure p) =>
        p.Status != ProcedureStatus.Archived
        && (u.IsAdmin || u.IsQuality || p.OwnerId == u.Id || (u.Has(Roles.Author) && InDept(u, p.DepartmentId)));

    /// <summary>المراجعة (المستوى الأول): مراجع الإدارة أو الجودة. لا يراجع أحد إصداراً كتبه بنفسه (عدا مدير النظام).</summary>
    public static bool CanReview(AppUser u, Procedure p, ProcedureVersion v) =>
        (u.IsAdmin || u.IsQuality || (u.Has(Roles.Reviewer) && InDept(u, p.DepartmentId)))
        && (u.IsAdmin || v.CreatedById != u.Id);

    /// <summary>
    /// الاعتماد النهائي: المعتمِد أو الجودة. في وضع المستوى الواحد يعتمد مدير الإدارة (المراجع) إجراءات إدارته أيضاً.
    /// لا يعتمد أحد إصداراً كتبه بنفسه (عدا مدير النظام).
    /// </summary>
    public static bool CanApprove(AppUser u, Procedure p, ProcedureVersion v, int approvalLevels) =>
        (u.IsAdmin || u.IsQuality || u.Has(Roles.Approver)
            || (approvalLevels == 1 && u.Has(Roles.Reviewer) && InDept(u, p.DepartmentId)))
        && (u.IsAdmin || v.CreatedById != u.Id);

    public static bool CanArchive(AppUser u) => u.IsAdmin || u.IsQuality;
    public static bool CanManageCategories(AppUser u) => u.IsAdmin || u.IsQuality;
}
