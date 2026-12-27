import assert from "node:assert/strict";
import test from "node:test";
import { indexedDB } from "fake-indexeddb";
import {
  chatScopeId,
  loadChatHistory,
  saveChatHistory,
} from "./chatHistory.ts";
import type { ChatHistoryDocument } from "../../features/canvasChat/types.ts";
Object.assign(globalThis, {
  indexedDB,
  location: { origin: "https://canvas.test" },
});
const scope = {
  userId: "alice",
  workspaceId: "workspace",
  projectId: "project",
};
const document: ChatHistoryDocument = {
  schemaVersion: 1,
  scope,
  activeId: "c",
  conversations: [
    {
      id: "c",
      title: "Private secret conversation",
      updatedAt: 1,
      model: "",
      draft: "Secret draft",
      references: [],
      exchanges: [],
    },
  ],
};
function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
test("encrypted history survives reopen and isolates users, projects and origins", async () => {
  await Promise.all([
    saveChatHistory(document),
    saveChatHistory({ ...document, scope: { ...scope, projectId: "other" } }),
  ]);
  assert.deepEqual(await loadChatHistory(scope), document);
  assert.equal(await loadChatHistory({ ...scope, userId: "bob" }), null);
  const db = await req(indexedDB.open("ai-canvas-cloud-chat-history", 1));
  const raw = await req(
    db
      .transaction("histories", "readonly")
      .objectStore("histories")
      .get(chatScopeId(scope)),
  );
  assert.doesNotMatch(
    new TextDecoder().decode(raw.ciphertext),
    /Secret|Private/,
  );
  const key = await req(
    db
      .transaction("keys", "readonly")
      .objectStore("keys")
      .get(JSON.stringify([location.origin, scope.userId])),
  );
  assert.equal(key.extractable, false);
  // Copy encrypted bytes into another project: authenticated associated data must reject them.
  const foreign = { ...scope, projectId: "tampered" };
  const tx = db.transaction("histories", "readwrite");
  tx.objectStore("histories").put(raw, chatScopeId(foreign));
  await new Promise<void>((resolve) => {
    tx.oncomplete = () => resolve();
  });
  await assert.rejects(() => loadChatHistory(foreign));
  db.close();
  Object.assign(globalThis, { location: { origin: "https://another.test" } });
  assert.equal(await loadChatHistory(scope), null);
});
