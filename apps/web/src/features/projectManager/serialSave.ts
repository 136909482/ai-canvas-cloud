// Read snapshots inside the queued operation, after the preceding save settles.
export function createSerialSaveQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  return function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = tail.then(operation);
    tail = result.catch(() => undefined);
    return result;
  };
}

export async function flushProjectSaves(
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
