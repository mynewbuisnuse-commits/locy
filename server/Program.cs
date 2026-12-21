// LOCY — this app was made by Abalayla (Ammar)

using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http.Features;

var builder = WebApplication.CreateBuilder(args);

builder.WebHost.ConfigureKestrel(options => options.Limits.MaxRequestBodySize = 64L * 1024 * 1024);

var cloudKey = ReadKey("LOCY_CLOUD_KEY", "VITE_LOCY_CLOUD_KEY");
var ocrKey = ReadKey("LOCY_OCR_KEY", "VITE_LOCY_OCR_KEY");

var cloudBase = (Environment.GetEnvironmentVariable("LOCY_CLOUD_BASE_URL") ?? string.Empty).Trim().TrimEnd('/');
if (cloudBase.Length == 0) cloudBase = "https://backend.sovereigneg.com/v1";

const string OcrEndpoint = "https://api.ocrrouter.ai/v1/ocr";
const string DefaultOcrModel = "tesseract/tesseract";

builder.Services.AddHttpClient("cloud", client =>
{
    client.Timeout = Timeout.InfiniteTimeSpan;
    client.DefaultRequestHeaders.UserAgent.ParseAdd("locy-api/1.0");
});

builder.Services.AddHttpClient("ocr", client =>
{
    client.Timeout = Timeout.InfiniteTimeSpan;
    client.DefaultRequestHeaders.UserAgent.ParseAdd("locy-api/1.0");
});

var app = builder.Build();

app.Use(async (context, next) =>
{
    context.Response.Headers["Access-Control-Allow-Origin"] = "*";
    context.Response.Headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization";
    context.Response.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
    context.Response.Headers["Access-Control-Max-Age"] = "86400";
    if (HttpMethods.IsOptions(context.Request.Method))
    {
        context.Response.StatusCode = StatusCodes.Status204NoContent;
        return;
    }
    await next();
});

app.MapGet("/healthz", () => Results.Json(new { ok = true }));

app.MapGet("/v1/models", async (HttpContext context, IHttpClientFactory factory) =>
{
    if (cloudKey.Length == 0)
    {
        await WriteError(context, StatusCodes.Status503ServiceUnavailable, "Cloud key is not configured on the server.");
        return;
    }

    var client = factory.CreateClient("cloud");
    using var timeout = CancellationTokenSource.CreateLinkedTokenSource(context.RequestAborted);
    timeout.CancelAfter(TimeSpan.FromSeconds(120));

    try
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, cloudBase + "/models");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", cloudKey);
        using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
        var body = await response.Content.ReadAsStringAsync(timeout.Token);
        context.Response.StatusCode = (int)response.StatusCode;
        context.Response.ContentType = response.Content.Headers.ContentType?.ToString() ?? "application/json";
        await context.Response.WriteAsync(body, timeout.Token);
    }
    catch (OperationCanceledException) when (!context.RequestAborted.IsCancellationRequested)
    {
        await WriteError(context, StatusCodes.Status504GatewayTimeout, "The cloud did not answer in time.");
    }
    catch (Exception error)
    {
        await WriteError(context, StatusCodes.Status502BadGateway, "The cloud request failed: " + Scrub(error.Message));
    }
});

app.MapPost("/v1/chat/completions", async (HttpContext context, IHttpClientFactory factory) =>
{
    if (cloudKey.Length == 0)
    {
        await WriteError(context, StatusCodes.Status503ServiceUnavailable, "Cloud key is not configured on the server.");
        return;
    }

    var body = await ReadBody(context);
    if (body.Trim().Length == 0)
    {
        await WriteError(context, StatusCodes.Status400BadRequest, "Request body is required.");
        return;
    }

    var client = factory.CreateClient("cloud");
    using var timeout = CancellationTokenSource.CreateLinkedTokenSource(context.RequestAborted);
    timeout.CancelAfter(TimeSpan.FromSeconds(120));

    HttpResponseMessage response;
    try
    {
        var request = new HttpRequestMessage(HttpMethod.Post, cloudBase + "/chat/completions");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", cloudKey);
        request.Headers.Accept.ParseAdd("text/event-stream");
        var content = new ByteArrayContent(Encoding.UTF8.GetBytes(body));
        content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
        request.Content = content;
        response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
    }
    catch (OperationCanceledException) when (!context.RequestAborted.IsCancellationRequested)
    {
        await WriteError(context, StatusCodes.Status504GatewayTimeout, "The cloud did not answer in time.");
        return;
    }
    catch (Exception error)
    {
        await WriteError(context, StatusCodes.Status502BadGateway, "The cloud request failed: " + Scrub(error.Message));
        return;
    }

    using (response)
    {
        timeout.CancelAfter(TimeSpan.FromMinutes(10));
        context.Response.StatusCode = (int)response.StatusCode;
        if (response.Content.Headers.ContentType is not null)
        {
            context.Response.ContentType = response.Content.Headers.ContentType.ToString();
        }
        context.Response.Headers["Cache-Control"] = "no-cache";
        context.Response.Headers["X-Accel-Buffering"] = "no";
        context.Features.Get<IHttpResponseBodyFeature>()?.DisableBuffering();

        try
        {
            await using var upstream = await response.Content.ReadAsStreamAsync(timeout.Token);
            var buffer = new byte[16 * 1024];
            while (true)
            {
                var read = await upstream.ReadAsync(buffer, timeout.Token);
                if (read <= 0) break;
                await context.Response.Body.WriteAsync(buffer.AsMemory(0, read), timeout.Token);
                await context.Response.Body.FlushAsync(timeout.Token);
            }
        }
        catch (OperationCanceledException)
        {
        }
        catch (Exception error)
        {
            if (!context.Response.HasStarted)
            {
                await WriteError(context, StatusCodes.Status502BadGateway, "The cloud stream failed: " + Scrub(error.Message));
            }
        }
    }
});

app.MapPost("/v1/ocr", async (HttpContext context, IHttpClientFactory factory) =>
{
    if (ocrKey.Length == 0)
    {
        await WriteError(context, StatusCodes.Status503ServiceUnavailable, "OCR key is not configured on the server.");
        return;
    }

    var body = await ReadBody(context);
    if (body.Trim().Length == 0)
    {
        await WriteError(context, StatusCodes.Status400BadRequest, "Request body is required.");
        return;
    }

    string model;
    string format;
    string filename;
    string fileBase64;
    try
    {
        using var document = JsonDocument.Parse(body);
        var root = document.RootElement;
        if (root.ValueKind != JsonValueKind.Object)
        {
            await WriteError(context, StatusCodes.Status400BadRequest, "Request body must be a JSON object.");
            return;
        }
        model = GetString(root, "model");
        format = GetString(root, "format");
        filename = GetString(root, "filename");
        fileBase64 = GetString(root, "file_base64");
    }
    catch (JsonException)
    {
        await WriteError(context, StatusCodes.Status400BadRequest, "Request body must be valid JSON.");
        return;
    }

    if (model.Length == 0) model = DefaultOcrModel;
    if (format.Length == 0) format = "text";
    if (filename.Length == 0) filename = "page.jpg";
    if (fileBase64.Length == 0)
    {
        await WriteError(context, StatusCodes.Status400BadRequest, "file_base64 is required.");
        return;
    }

    var comma = fileBase64.IndexOf(',');
    if (comma >= 0 && fileBase64.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
    {
        fileBase64 = fileBase64[(comma + 1)..];
    }

    var payload = JsonSerializer.Serialize(new
    {
        model,
        file_base64 = fileBase64,
        format,
        filename,
    });

    var client = factory.CreateClient("ocr");
    using var timeout = CancellationTokenSource.CreateLinkedTokenSource(context.RequestAborted);
    timeout.CancelAfter(TimeSpan.FromMinutes(5));

    try
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, OcrEndpoint);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", ocrKey);
        var content = new ByteArrayContent(Encoding.UTF8.GetBytes(payload));
        content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
        request.Content = content;
        using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);

        if (!response.IsSuccessStatusCode)
        {
            var details = Scrub(await response.Content.ReadAsStringAsync(timeout.Token));
            if (details.Length > 600) details = details[..600];
            await WriteJson(context, (int)response.StatusCode, new
            {
                error = "OCR request failed.",
                status = (int)response.StatusCode,
                details,
            });
            return;
        }

        var raw = await response.Content.ReadAsStringAsync(timeout.Token);
        await WriteJson(context, StatusCodes.Status200OK, new { text = ExtractOcrText(raw) });
    }
    catch (OperationCanceledException) when (!context.RequestAborted.IsCancellationRequested)
    {
        await WriteError(context, StatusCodes.Status504GatewayTimeout, "The OCR service did not answer in time.");
    }
    catch (Exception error)
    {
        await WriteError(context, StatusCodes.Status502BadGateway, "The OCR request failed: " + Scrub(error.Message));
    }
});

app.Run();

static string ReadKey(string primary, string fallback)
{
    var value = (Environment.GetEnvironmentVariable(primary) ?? string.Empty).Trim();
    if (value.Length == 0) value = (Environment.GetEnvironmentVariable(fallback) ?? string.Empty).Trim();
    return value;
}

static async Task<string> ReadBody(HttpContext context)
{
    using var reader = new StreamReader(context.Request.Body, Encoding.UTF8);
    return await reader.ReadToEndAsync(context.RequestAborted);
}

static string GetString(JsonElement root, string name)
{
    if (!root.TryGetProperty(name, out var value)) return string.Empty;
    if (value.ValueKind == JsonValueKind.String) return (value.GetString() ?? string.Empty).Trim();
    return string.Empty;
}

static async Task WriteJson(HttpContext context, int status, object payload)
{
    if (context.Response.HasStarted) return;
    context.Response.StatusCode = status;
    context.Response.ContentType = "application/json; charset=utf-8";
    await context.Response.WriteAsync(JsonSerializer.Serialize(payload));
}

static Task WriteError(HttpContext context, int status, string message)
{
    return WriteJson(context, status, new { error = message });
}

static string ExtractOcrText(string raw)
{
    if (string.IsNullOrWhiteSpace(raw)) return string.Empty;
    string picked = string.Empty;
    try
    {
        using var document = JsonDocument.Parse(raw);
        var root = document.RootElement;
        if (root.ValueKind == JsonValueKind.Object)
        {
            var pages = new List<string>();
            if (root.TryGetProperty("pages", out var pagesElement) && pagesElement.ValueKind == JsonValueKind.Array)
            {
                foreach (var page in pagesElement.EnumerateArray())
                {
                    if (page.ValueKind != JsonValueKind.Object) continue;
                    if (!page.TryGetProperty("markdown", out var markdown)) continue;
                    if (markdown.ValueKind != JsonValueKind.String) continue;
                    var text = markdown.GetString();
                    if (!string.IsNullOrWhiteSpace(text)) pages.Add(text);
                }
            }
            if (pages.Count > 0) picked = string.Join("\n\n", pages);
            if (picked.Length == 0 && root.TryGetProperty("markdown", out var rootMarkdown) && rootMarkdown.ValueKind == JsonValueKind.String)
            {
                picked = rootMarkdown.GetString() ?? string.Empty;
            }
            if (picked.Length == 0 && root.TryGetProperty("output", out var output) && output.ValueKind == JsonValueKind.Object
                && output.TryGetProperty("data", out var data) && data.ValueKind == JsonValueKind.String)
            {
                picked = data.GetString() ?? string.Empty;
            }
            if (picked.Length == 0 && root.TryGetProperty("text", out var textElement) && textElement.ValueKind == JsonValueKind.String)
            {
                picked = textElement.GetString() ?? string.Empty;
            }
        }
    }
    catch (JsonException)
    {
        picked = raw;
    }
    return Regex.Replace(picked, "<!--[\\s\\S]*?-->", string.Empty).Trim();
}

string Scrub(string value)
{
    var output = value ?? string.Empty;
    if (cloudKey.Length > 0) output = output.Replace(cloudKey, "[redacted]", StringComparison.Ordinal);
    if (ocrKey.Length > 0) output = output.Replace(ocrKey, "[redacted]", StringComparison.Ordinal);
    return output;
}
