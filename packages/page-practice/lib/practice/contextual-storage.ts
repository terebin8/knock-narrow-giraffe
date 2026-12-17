import { Feedback } from "@keybr/textinput";
import { type ContextualObservation } from "./contextual-data.ts";

const databaseName = "keybr-contextual-history";
const databaseVersion = 1;
const objectStoreName = "observations";

type StoredObservation = ContextualObservation & { readonly userKey: string };

export function contextualUserKey(userId: string | null): string {
  return userId == null ? "anonymous" : `user:${userId}`;
}

export class ContextualDataStorage {
  readonly #userKey: string;

  constructor(userKey: string) {
    this.#userKey = userKey;
  }

  async load(): Promise<ContextualObservation[]> {
    const db = await openDatabase();
    try {
      const tx = db.transaction(objectStoreName, "readonly");
      const completed = transactionResult(tx);
      const request = tx
        .objectStore(objectStoreName)
        .index("userKey")
        .getAll(this.#userKey);
      const [values] = await Promise.all([
        requestResult<unknown[]>(request),
        completed,
      ]);
      return values.map((value) => {
        if (!isContextualObservation(value)) {
          throw new Error("Invalid contextual observation in storage");
        }
        const { userKey: _userKey, ...observation } = value;
        return observation;
      });
    } finally {
      db.close();
    }
  }

  async append(observations: readonly ContextualObservation[]): Promise<void> {
    if (observations.length === 0) {
      return;
    }
    const db = await openDatabase();
    try {
      const tx = db.transaction(objectStoreName, "readwrite");
      const completed = transactionResult(tx);
      const store = tx.objectStore(objectStoreName);
      for (const observation of observations) {
        store.add({ ...observation, userKey: this.#userKey });
      }
      await completed;
    } finally {
      db.close();
    }
  }

  async clear(): Promise<void> {
    const db = await openDatabase();
    try {
      const tx = db.transaction(objectStoreName, "readwrite");
      const completed = transactionResult(tx);
      const store = tx.objectStore(objectStoreName);
      const request = store.index("userKey").openKeyCursor(this.#userKey);
      const deleted = new Promise<void>((resolve, reject) => {
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const cursor = request.result;
          if (cursor == null) {
            resolve();
          } else {
            store.delete(cursor.primaryKey);
            cursor.continue();
          }
        };
      });
      await Promise.all([deleted, completed]);
    } finally {
      db.close();
    }
  }
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, databaseVersion);
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error("Contextual storage is blocked"));
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(objectStoreName, {
        autoIncrement: true,
      });
      store.createIndex("userKey", "userKey");
    };
    request.onsuccess = () => resolve(request.result);
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

function transactionResult(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
    tx.oncomplete = () => resolve();
  });
}

function isContextualObservation(value: unknown): value is StoredObservation {
  if (value == null || typeof value !== "object") {
    return false;
  }
  const item = value as Record<string, unknown>;
  return (
    item.version === 1 &&
    typeof item.userKey === "string" &&
    typeof item.sessionId === "string" &&
    (item.source === "guided" || item.source === "error-training") &&
    Number.isFinite(item.timeStamp) &&
    Number.isFinite(item.inputTimeStamp) &&
    typeof item.layoutId === "string" &&
    typeof item.languageId === "string" &&
    (item.inputType === "appendChar" ||
      item.inputType === "appendLineBreak" ||
      item.inputType === "clearChar" ||
      item.inputType === "clearWord") &&
    (item.feedback === Feedback.Succeeded ||
      item.feedback === Feedback.Recovered ||
      item.feedback === Feedback.Failed) &&
    Number.isSafeInteger(item.textPosition) &&
    Number.isSafeInteger(item.nextTextPosition) &&
    typeof item.word === "string" &&
    Number.isSafeInteger(item.position) &&
    typeof item.intended === "string" &&
    "actual" in item &&
    typeof item.actual !== "undefined" &&
    (item.actual == null || typeof item.actual === "string") &&
    (item.errorType === "correct" ||
      item.errorType === "substitution" ||
      item.errorType === "omission" ||
      item.errorType === "duplication" ||
      item.errorType === "transposition" ||
      item.errorType === "other") &&
    "previous" in item &&
    typeof item.previous !== "undefined" &&
    (item.previous == null || typeof item.previous === "string") &&
    "following" in item &&
    typeof item.following !== "undefined" &&
    (item.following == null || typeof item.following === "string") &&
    Number.isFinite(item.timeToType) &&
    Array.isArray(item.acceptedSteps) &&
    item.acceptedSteps.every(
      (step: unknown) =>
        step != null &&
        typeof step === "object" &&
        "position" in step &&
        Number.isSafeInteger(step.position) &&
        "codePoint" in step &&
        Number.isSafeInteger(step.codePoint) &&
        "timeStamp" in step &&
        Number.isFinite(step.timeStamp) &&
        "timeToType" in step &&
        Number.isFinite(step.timeToType) &&
        "typo" in step &&
        typeof step.typo === "boolean",
    )
  );
}
