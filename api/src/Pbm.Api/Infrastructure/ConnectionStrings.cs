using Npgsql;

namespace Pbm.Api.Infrastructure;

public static class ConnectionStrings
{
    /// <summary>
    /// يقبل صيغة Npgsql العادية أو رابط postgres:// (كما تعطيه Render وغيرها) ويحوّله لصيغة Npgsql.
    /// </summary>
    public static string Normalize(string value)
    {
        if (!value.StartsWith("postgres://", StringComparison.OrdinalIgnoreCase) &&
            !value.StartsWith("postgresql://", StringComparison.OrdinalIgnoreCase))
            return value;

        var uri = new Uri(value);
        var userInfo = uri.UserInfo.Split(':', 2);
        var builder = new NpgsqlConnectionStringBuilder
        {
            Host = uri.Host,
            Port = uri.Port > 0 ? uri.Port : 5432,
            Database = Uri.UnescapeDataString(uri.AbsolutePath.TrimStart('/')),
            Username = Uri.UnescapeDataString(userInfo[0]),
            Password = userInfo.Length > 1 ? Uri.UnescapeDataString(userInfo[1]) : null,
        };

        var query = System.Web.HttpUtility.ParseQueryString(uri.Query);
        var sslMode = query["sslmode"];
        if (!string.IsNullOrEmpty(sslMode) && Enum.TryParse<SslMode>(sslMode.Replace("-", ""), true, out var mode))
            builder.SslMode = mode;
        else if (uri.Host.Contains('.') && uri.Host != "127.0.0.1")
            // مضيف عام (مثل *.render.com) يتطلب TLS؛ المضيف الداخلي بلا نقاط (شبكة Render الخاصة) لا يحتاجه.
            builder.SslMode = SslMode.Require;

        return builder.ConnectionString;
    }
}
