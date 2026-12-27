import { Type } from "@sinclair/typebox";

const nullableString = Type.Union([Type.String(), Type.Null()]);
export const AssetLibraryItemSchema = Type.Object(
  {
    id: Type.String(),
    assetId: Type.String(),
    thumbnailAssetId: nullableString,
    name: Type.String(),
    folderId: nullableString,
    favorite: Type.Boolean(),
    state: Type.Union([Type.Literal("active"), Type.Literal("trash")]),
    collectedAt: Type.String(),
    updatedAt: Type.String(),
    trashedAt: nullableString,
    trashExpiresAt: nullableString,
    mimeType: Type.String(),
    byteSize: Type.Number(),
    width: Type.Union([Type.Number(), Type.Null()]),
    height: Type.Union([Type.Number(), Type.Null()]),
    source: Type.String(),
  },
  { additionalProperties: false },
);
export const AssetLibraryItemsResponseSchema = Type.Object({
  items: Type.Array(AssetLibraryItemSchema),
  nextCursor: nullableString,
});
export const AssetLibraryBatchResponseSchema = Type.Object({
  items: Type.Array(AssetLibraryItemSchema),
});
export const AssetLibraryItemResponseSchema = Type.Object({
  item: AssetLibraryItemSchema,
});
export const UpdateAssetLibraryItemRequestSchema = Type.Object(
  {
    name: Type.Optional(Type.String()),
    folderId: Type.Optional(nullableString),
    favorite: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false, minProperties: 1 },
);
const ids = Type.Array(Type.String(), { minItems: 1, maxItems: 100 });
export const AssetLibraryBatchRequestSchema = Type.Union([
  Type.Object(
    { ids, action: Type.Literal("move"), folderId: nullableString },
    { additionalProperties: false },
  ),
  Type.Object(
    { ids, action: Type.Literal("favorite"), favorite: Type.Boolean() },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      ids,
      action: Type.Union([Type.Literal("trash"), Type.Literal("restore")]),
    },
    { additionalProperties: false },
  ),
]);
export const AssetLibraryFolderSchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  createdAt: Type.String(),
  updatedAt: Type.String(),
});
export const AssetLibraryFoldersResponseSchema = Type.Object({
  folders: Type.Array(AssetLibraryFolderSchema),
});
export const AssetLibraryFolderResponseSchema = Type.Object({
  folder: AssetLibraryFolderSchema,
});
export const CreateAssetLibraryFolderRequestSchema = Type.Object(
  {
    name: Type.String(),
    idempotencyKey: Type.String(),
  },
  { additionalProperties: false },
);
export const RenameAssetLibraryFolderRequestSchema = Type.Object(
  { name: Type.String() },
  { additionalProperties: false },
);
