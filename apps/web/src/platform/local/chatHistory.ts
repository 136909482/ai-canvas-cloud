import type {
  ChatHistoryDocument,
  ChatScope,
} from "@/features/canvasChat/types";

const DB_NAME = "ai-canvas-cloud-chat-history";
const encoder = new TextEncoder();
export function chatScopeId(scope: ChatScope) {
  return JSON.stringify([
    location.origin,
    scope.userId,
    scope.workspaceId,
    scope.projectId,
  ]);
}
function request<T>(value: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    value.onsuccess = () => resolve(value.result);
    value.onerror = () => reject(value.error);
  });
}
function transactionDone(value: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    value.oncomplete = () => resolve();
    value.onerror = () => reject(value.error);
    value.onabort = () => reject(value.error);
  });
}
async function database() {
  const opening = indexedDB.open(DB_NAME, 1);
  opening.onupgradeneeded = () => {
    opening.result.createObjectStore("keys");
    opening.result.createObjectStore("histories");
  };
  return request(opening);
}
async function ownerKey(db: IDBDatabase, scope: ChatScope) {
  const owner = JSON.stringify([location.origin, scope.userId]);
  const read = db.transaction("keys", "readonly");
  const readDone = transactionDone(read);
  const cached = (await request(read.objectStore("keys").get(owner))) as
    CryptoKey | undefined;
  await readDone;
  if (cached) return cached;
  const generated = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  // The lookup and insertion share one transaction, including across browser tabs.
  const transaction = db.transaction("keys", "readwrite");
  const done = transactionDone(transaction);
  const store = transaction.objectStore("keys");
  const existing = (await request(store.get(owner))) as CryptoKey | undefined;
  if (!existing) store.put(generated, owner);
  await done;
  return existing ?? generated;
}
export async function saveChatHistory(document: ChatHistoryDocument) {
  const db = await database();
  try {
    const id = chatScopeId(document.scope);
    const key = await ownerKey(db, document.scope);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: encoder.encode(id) },
      key,
      encoder.encode(JSON.stringify(document)),
    );
    const tx = db.transaction("histories", "readwrite");
    const done = transactionDone(tx);
    tx.objectStore("histories").put({ version: 1, iv, ciphertext }, id);
    await done;
  } finally {
    db.close();
  }
}
export async function loadChatHistory(
  scope: ChatScope,
): Promise<ChatHistoryDocument | null> {
  const db = await database();
  try {
    const id = chatScopeId(scope);
    const key = await ownerKey(db, scope);
    const tx = db.transaction("histories", "readonly");
    const done = transactionDone(tx);
    const record = (await request(tx.objectStore("histories").get(id))) as
      | {
          version: number;
          iv: Uint8Array<ArrayBuffer>;
          ciphertext: ArrayBuffer;
        }
      | undefined;
    await done;
    if (!record) return null;
    if (record.version !== 1) throw new Error("聊天记录版本不受支持");
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: record.iv, additionalData: encoder.encode(id) },
      key,
      record.ciphertext,
    );
    const document = JSON.parse(
      new TextDecoder().decode(plain),
    ) as ChatHistoryDocument;
    if (
      document.schemaVersion !== 1 ||
      chatScopeId(document.scope) !== id ||
      !Array.isArray(document.conversations)
    )
      throw new Error("聊天记录校验失败");
    return document;
  } finally {
    db.close();
  }
}
