import assert from "node:assert/strict";
import test from "node:test";
import {
  importedAssetPurpose,
  importedAssetRoles,
  importedThumbnailPairs,
} from "../../dist/modules/assets/libraryImport.js";

const parentId = "11111111-1111-4111-8111-111111111111";
const childId = "22222222-2222-4222-8222-222222222222";
test("import classifies manual masks and auxiliary references conservatively and pairs explicit thumbnails", () => {
  const nodes = [
    {
      nodeType: "imageNode",
      data: {
        model: "manual-mask",
        imageAsset: {
          assetId: parentId,
          relativePath: `cloud-assets/${parentId}`,
          thumbnailRelativePath: `cloud-assets/${childId}`,
        },
      },
    },
  ];
  const roles = importedAssetRoles(nodes);
  assert.equal(
    importedAssetPurpose(
      { assetKind: "edit", mimeType: "image/png" },
      roles.get(parentId)!,
    ),
    "mask",
  );
  assert.equal(
    importedAssetPurpose(
      { assetKind: "thumbnail", mimeType: "image/png" },
      roles.get(childId)!,
    ),
    "thumbnail",
  );
  assert.equal(
    importedAssetPurpose(
      { assetKind: "edit", mimeType: "image/png" },
      new Set(),
    ),
    "legacy",
  );
  assert.equal(
    importedAssetPurpose(
      { assetKind: "upload", mimeType: "image/png" },
      new Set(["source"]),
    ),
    "image",
  );
  assert.equal(
    importedAssetPurpose(
      { assetKind: "upload", mimeType: "image/png" },
      new Set(["source", "mask"]),
    ),
    "mask",
  );
  assert.deepEqual(importedThumbnailPairs(nodes), [{ parentId, childId }]);
});
