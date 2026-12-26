import assert from "node:assert/strict";
import test from "node:test";
import {
  canSubmit,
  editorRows,
  formatted,
  hasSelection,
  parts,
  questions,
  rowError,
  rowFields,
  setAnswer,
} from "./src/classroom/formats.ts";

const match = {
  kind: "match",
  choices: ["warm", "cold", "холодный", "тёплый"],
};
const listening = {
  kind: "listening",
  choices: ["Where?", "When?"],
};

test("a table round-trips empty cells, quotes and punctuation without storing an answer", () => {
  const rows = [
    ["Day", "Note", "Time"],
    ["Monday", 'Bring "tea", please | coffee', ""],
  ];
  const fields = rowFields("table", rows);
  assert.deepEqual(fields.accepted, []);
  assert.deepEqual(editorRows("table", fields), rows);
  assert.equal(rowError("table", fields), "");
  assert.equal(hasSelection("table"), false);
  assert.match(
    rowError(
      "table",
      rowFields("table", [
        ["A", " "],
        ["1", ""],
      ]),
    ),
    /заголовки/,
  );
  assert.match(
    rowError(
      "table",
      rowFields("table", [
        ["A", "B"],
        ["", " "],
      ]),
    ),
    /строке 1/,
  );
});

test("only an editor with the key reconstructs a match; the options aren't the key", () => {
  const original = { ...match, accepted: ["тёплый", "холодный"] };
  const rows = editorRows("match", original);
  assert.deepEqual(rows, [
    ["warm", "тёплый"],
    ["cold", "холодный"],
  ]);
  assert.deepEqual(questions(match), ["warm", "cold"]);
  assert.deepEqual(rowFields("match", rows), {
    choices: ["warm", "cold"],
    accepted: original.accepted,
  });
  rows[1][1] = "прохладный";
  const edited = rowFields("match", rows);
  assert.deepEqual(edited.accepted, ["тёплый", "прохладный"]);
  assert.deepEqual(editorRows("match", edited), rows);
  assert.deepEqual(original.choices, ["warm", "cold", "холодный", "тёплый"]);
  assert.equal(rowError("match", edited), "");
  for (const column of ["choices", "accepted"]) {
    assert.match(
      rowError("match", { ...edited, [column]: ["one", " one "] }),
      /разные/,
    );
  }
});

test("a partial match preserves blank positions, can be cleared and swaps occupied options", () => {
  const partial = setAnswer(match, "", 1, "тёплый");
  assert.deepEqual(parts(partial), ["", "тёплый"]);
  assert.equal(canSubmit(match, partial), false);
  assert.equal(setAnswer(match, partial, 1, ""), "");
  const full = setAnswer(match, partial, 0, "холодный");
  assert.equal(canSubmit(match, full), true);
  const swapped = setAnswer(match, full, 1, "холодный");
  assert.deepEqual(parts(swapped), ["тёплый", "холодный"]);
  assert.equal(
    formatted("match", swapped, match.choices),
    "1. warm → тёплый\n2. cold → холодный",
  );
  assert.equal(canSubmit(match, '["тёплый","тёплый"]'), false);
  assert.equal(canSubmit(match, '["тёплый","unknown"]'), false);
  assert.equal(canSubmit(match, '["тёплый"]'), false);
});

test("listening preserves answer alternatives and allows identical student answers", () => {
  const rows = [
    ["Where?", "London | in London"],
    ["When?", "today"],
  ];
  const fields = rowFields("listening", rows);
  assert.deepEqual(fields.choices, listening.choices);
  assert.equal(rowError("listening", fields), "");
  assert.deepEqual(editorRows("listening", fields), rows);
  assert.match(
    rowError("listening", { ...fields, accepted: ["a | | b", "today"] }),
    /разделителями/,
  );
  const partial = setAnswer(listening, "", 1, "yes");
  assert.equal(formatted("listening", partial), "1. —\n2. yes");
  assert.equal(canSubmit(listening, partial), false);
  assert.equal(
    canSubmit(listening, setAnswer(listening, partial, 0, "  ")),
    false,
  );
  const complete = setAnswer(listening, partial, 0, "yes");
  assert.deepEqual(parts(complete), ["yes", "yes"]);
  assert.equal(canSubmit(listening, complete), true);
  assert.equal(
    formatted("listening", complete, fields.choices),
    "1. Where? → yes\n2. When? → yes",
  );
  assert.equal(canSubmit(listening, "not JSON"), false);
  assert.equal(
    canSubmit(listening, JSON.stringify(["a".repeat(501), "b"])),
    false,
  );
  assert.equal(canSubmit(listening, '["a",42]'), false);
});

test("classic formats keep their previous completion and display rules", () => {
  const order = { kind: "order", choices: ["matter", "Details"] };
  assert.equal(canSubmit(order, '["Details"]'), false);
  assert.equal(canSubmit(order, '["Details","matter"]'), true);
  assert.equal(formatted("order", '["Details","matter"]'), "Details matter");
  assert.equal(formatted("multi", '["a","b"]'), "a · b");
  assert.equal(formatted("open", '["my own text"]'), '["my own text"]');
  assert.equal(canSubmit({ kind: "gap", choices: [] }, "  "), false);
});
