using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using Kalendar.WebApi.Tasks;
using Microsoft.AspNetCore.WebUtilities;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kalendar.WebApi.Sharing;

static class ShareEndpoints
{
    public static void MapShareEndpoints(this WebApplication app)
    {
        var share = app.MapGroup("/api/share").RequireAuthorization();
        share.MapGet("", async (ClaimsPrincipal principal, IMongoDatabase db, CancellationToken ct) =>
        {
            var userId = UserId(principal);
            var existing = await Shares(db).Find(x => x.UserId == userId).FirstOrDefaultAsync(ct);
            return existing is null ? Results.NotFound() : Results.Ok(new { token = existing.Token });
        });
        share.MapPost("", async (ClaimsPrincipal principal, IMongoDatabase db, TimeProvider clock, CancellationToken ct) =>
        {
            var userId = UserId(principal);
            var existing = await Shares(db).Find(x => x.UserId == userId).FirstOrDefaultAsync(ct);
            if (existing is not null) return Results.Ok(new { token = existing.Token });
            var created = new ShareDocument
            {
                Id = ObjectId.GenerateNewId(),
                UserId = userId,
                Token = WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32)),
                CreatedAt = clock.GetUtcNow().UtcDateTime
            };
            try
            {
                await Shares(db).InsertOneAsync(created, cancellationToken: ct);
                return Results.Ok(new { token = created.Token });
            }
            catch (MongoWriteException exception) when (exception.WriteError.Category == ServerErrorCategory.DuplicateKey)
            {
                existing = await Shares(db).Find(x => x.UserId == userId).FirstAsync(ct);
                return Results.Ok(new { token = existing.Token });
            }
        });
        share.MapDelete("", async (ClaimsPrincipal principal, IMongoDatabase db, CancellationToken ct) =>
        {
            var userId = UserId(principal);
            await Shares(db).DeleteOneAsync(x => x.UserId == userId, ct);
            return Results.NoContent();
        });

        var shared = app.MapGroup("/api/shared/{token}").RequireRateLimiting("shared");
        shared.MapGet("/tasks", async (string token, HttpRequest request, IMongoDatabase db, TimeProvider clock, CancellationToken ct) =>
            await OwnerAsync(token, db, ct) is { } owner
                ? await TaskEndpoints.QueryTasksAsync(request, owner, db, clock, PublicTask, ct)
                : Results.NotFound());
        shared.MapGet("/lists", async (string token, IMongoDatabase db, CancellationToken ct) =>
        {
            if (await OwnerAsync(token, db, ct) is not { } owner) return Results.NotFound();
            var lists = await TaskEndpoints.Lists(db).Find(x => x.UserId == owner).SortBy(x => x.Name).ToListAsync(ct);
            return Results.Ok(lists.Select(list => new { id = list.Id.ToString(), list.Name, list.Color }));
        });
    }

    static async Task<ObjectId?> OwnerAsync(string token, IMongoDatabase db, CancellationToken ct)
    {
        if (!Regex.IsMatch(token, "^[A-Za-z0-9_-]{43}$")) return null;
        var share = await Shares(db).Find(x => x.Token == token).FirstOrDefaultAsync(ct);
        return share?.UserId;
    }

    static object PublicTask(TaskDocument task) => new
    {
        id = task.Id.ToString(),
        listId = task.ListId?.ToString(),
        task.Title,
        task.StartAt,
        task.DueAt,
        task.Priority,
        task.Status,
        task.Tags,
        task.Recurrence
    };

    static ObjectId UserId(ClaimsPrincipal principal) => ObjectId.Parse(principal.FindFirstValue("sub"));
    internal static IMongoCollection<ShareDocument> Shares(IMongoDatabase db) => db.GetCollection<ShareDocument>("calendarShares");
}
