export async function saveBeforeLibraryNavigation(
  save: (options: {
    checkpoint: false;
  }) => Promise<"saved" | "storage-required" | "no-project">,
  hasChanges: () => boolean,
) {
  let result = await save({ checkpoint: false });
  while (result === "saved" && hasChanges())
    result = await save({ checkpoint: false });
  if (result !== "saved") throw new Error("画布尚未完成保存，请重试");
}
