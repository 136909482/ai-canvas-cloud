import assert from "node:assert/strict";
import test from "node:test";
import {
  getVisibleCreditLedgerEntries,
  ledgerEntryLabel,
  mergeCreditEntries,
} from "./creditLedger.ts";

test("credit history hides temporary official generation reservations", () => {
  const entries = [
    { type: "generation_reserve" as const },
    { type: "generation_capture" as const },
    { type: "generation_release" as const },
    { type: "admin_adjustment" as const },
  ];

  assert.deepEqual(
    getVisibleCreditLedgerEntries(entries).map((entry) => entry.type),
    ["generation_capture", "admin_adjustment"],
  );
});

test("ledger pagination preserves order, removes overlapping entries and identifies platform chat", () => {
  assert.deepEqual(
    mergeCreditEntries(
      [{ id: "a" }, { id: "b" }],
      [{ id: "b" }, { id: "c" }],
    ).map((e) => e.id),
    ["a", "b", "c"],
  );
  assert.equal(
    ledgerEntryLabel({
      type: "generation_capture",
      referenceType: "official_chat",
    }),
    "平台对话扣除",
  );
  assert.equal(
    ledgerEntryLabel({
      type: "generation_capture",
      referenceType: "official_task",
    }),
    "平台生成扣除",
  );
});
