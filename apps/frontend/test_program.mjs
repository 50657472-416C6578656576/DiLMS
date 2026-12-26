import assert from "node:assert/strict";
import test from "node:test";
import { copyDate, readOutline, snapshot } from "./src/program/fields.ts";

test("calendar dates stay in the target month, including leap years", () => {
  assert.equal(copyDate("2038-01-31", "2038-02"), "2038-02-28");
  assert.equal(copyDate("2038-01-31", "2040-02"), "2040-02-29");
  assert.equal(copyDate("2038-09-01", "2039-10"), "2039-10-01");
  assert.equal(copyDate("2038-01-31", "2100-02"), "2100-02-28");
  assert.equal(copyDate("2038-01-31", ""), "");
  assert.equal(copyDate("2038-01-31", "2039-13"), "");
});

test("only typed plan fields belonging to the selected lesson are copied", () => {
  const form = new FormData();
  form.set("goals", "book a room");
  form.set("goals-5", "  compare rates  ");
  form.set("materials-5", "  ");
  form.set("homework-5", "write a review");
  form.set("private_note-5", "never");
  form.set("link-5", "https://example.org/call");
  form.set("grammar-6", "future");
  assert.deepEqual(readOutline(form), { goals: "book a room" });
  assert.deepEqual(readOutline(form, "-5"), {
    goals: "compare rates",
    homework: "write a review",
  });
  assert.deepEqual(readOutline(form, "-6"), { grammar: "future" });
});

test("source identity includes lesson and topic revisions without personal data", () => {
  assert.deepEqual(
    snapshot({
      id: 8,
      revision: 3,
      material_id: 7,
      title: "Check in",
      outline_version: 2,
      link: "https://example.org",
      student: 58,
      published: true,
      changes: ["moved"],
    }),
    {
      id: 8,
      revision: 3,
      material_id: 7,
      source_title: "Check in",
      outline_version: 2,
    },
  );
});
