using System.Net.Http.Headers;
using System.Threading.Channels;
using Microsoft.Extensions.Options;
using Pbm.Api.Infrastructure;

namespace Pbm.Api.Services;

public record EmailMessage(string To, string Subject, string Html);

public interface IMailer
{
    bool Enabled { get; }
    Task SendAsync(EmailMessage message, CancellationToken ct);
}

/// <summary>يُستخدم حين لا يُضبط مفتاح Resend: لا يرسل شيئاً.</summary>
public class NullMailer : IMailer
{
    public bool Enabled => false;
    public Task SendAsync(EmailMessage message, CancellationToken ct) => Task.CompletedTask;
}

/// <summary>إرسال البريد عبر واجهة Resend (HTTPS).</summary>
public class ResendMailer(HttpClient http, IOptions<MailOptions> options) : IMailer
{
    public bool Enabled => true;

    public async Task SendAsync(EmailMessage message, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "https://api.resend.com/emails")
        {
            Content = JsonContent.Create(new
            {
                from = options.Value.From,
                to = new[] { message.To },
                subject = message.Subject,
                html = message.Html,
            }),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", options.Value.ResendApiKey);
        using var response = await http.SendAsync(request, ct);
        response.EnsureSuccessStatusCode();
    }
}

/// <summary>طابور البريد: الطلب لا ينتظر الإرسال، وفشل البريد لا يُفشل العملية.</summary>
public class EmailQueue
{
    private readonly Channel<EmailMessage> _channel = Channel.CreateBounded<EmailMessage>(
        new BoundedChannelOptions(1000) { FullMode = BoundedChannelFullMode.DropOldest });

    public void Enqueue(EmailMessage message) => _channel.Writer.TryWrite(message);
    public ChannelReader<EmailMessage> Reader => _channel.Reader;
}

public class EmailDispatcher(EmailQueue queue, IServiceScopeFactory scopes, ILogger<EmailDispatcher> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await foreach (var message in queue.Reader.ReadAllAsync(stoppingToken))
        {
            try
            {
                using var scope = scopes.CreateScope();
                await scope.ServiceProvider.GetRequiredService<IMailer>().SendAsync(message, stoppingToken);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogWarning(ex, "Failed to send email notification");
            }
        }
    }
}
