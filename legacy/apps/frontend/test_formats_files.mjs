import assert from "node:assert/strict";
import test from "node:test";
import {
  uploadIssue,
  withAttachments,
} from "./src/classroom/homeworkUpload.ts";

const sheet = new File(["worksheet"], "Задание.PDF", {
  type: "application/pdf",
});
const image = new File(["image"], "photo.JpEg", { type: "image/jpeg" });

test("assign without files retains JSON; multipart preserves types, order and repeated fields", () => {
  const payload = {
    id: 33,
    version: 3,
    previous_visible: false,
    reveal_on_assign: true,
    fresh: true,
    priority: false,
    previous_priority: null,
    adaptive: { steps: [{ prompt: "First" }] },
  };
  assert.equal(withAttachments(payload, []), payload);
  const form = withAttachments(payload, [sheet, image]);
  assert.ok(form instanceof FormData);
  assert.deepEqual([...form.keys()], ["payload", "attachments", "attachments"]);
  assert.deepEqual(JSON.parse(form.get("payload")), payload);
  assert.deepEqual(
    form.getAll("attachments").map((file) => file.name),
    [sheet.name, image.name],
  );
});

test("submission remains retryable with the same id and bytes and no duplicated file entries", async () => {
  const payload = { id: 20, version: 4, request_id: "retry-this-submission" };
  const files = [image];
  for (let i = 0; i < 2; i++) {
    const form = withAttachments(payload, files);
    assert.deepEqual(JSON.parse(form.get("payload")), payload);
    assert.equal(form.getAll("attachments").length, 1);
    assert.equal(await form.get("attachments").text(), "image");
  }
  assert.equal(files[0], image);
  assert.equal(withAttachments(payload, []), payload);
});

test("count, aggregate size, empty files and unsupported extensions are checked before sending", () => {
  const limit = 10 * 1024 * 1024;
  assert.equal(uploadIssue([]), "");
  assert.equal(
    uploadIssue([
      sheet,
      image,
      ...[".jpg", ".PNG", ".webp"].map((ext) => new File(["x"], "pic" + ext)),
    ]),
    "",
  );
  assert.match(uploadIssue(Array(6).fill(image)), /5 файлов/);
  assert.match(uploadIssue([new File([], "empty.pdf")]), /пустые/);
  assert.match(
    uploadIssue([new File(["x"], "not-an-image.jpg.txt")]),
    /только PDF/,
  );
  const full = { name: "large.pdf", size: limit - image.size };
  assert.equal(uploadIssue([full, image]), "");
  assert.match(uploadIssue([full, image, sheet]), /10 МБ/);
});
