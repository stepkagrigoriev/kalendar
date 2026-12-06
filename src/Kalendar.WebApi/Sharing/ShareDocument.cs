using MongoDB.Bson;

namespace Kalendar.WebApi.Sharing;

public sealed class ShareDocument
{
    public ObjectId Id { get; set; }
    public ObjectId UserId { get; set; }
    public string Token { get; set; } = "";
    public DateTime CreatedAt { get; set; }
}
