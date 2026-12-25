import assert from "node:assert/strict";
import test from "node:test";
import { lessonInstant, timeDifference } from "./src/timeDifference.ts";

const winter = "2026-01-15T20:45:59.500Z";
const summer = "2026-07-15T20:45:00Z";

test("the sign is relative to the teacher, even across day boundaries", () => {
  assert.deepEqual(
    timeDifference("Asia/Yekaterinburg", "Europe/Moscow", winter),
    { minutes: 120, label: "+2 ч" },
  );
  assert.deepEqual(
    timeDifference("Europe/Moscow", "Asia/Yekaterinburg", winter),
    { minutes: -120, label: "−2 ч" },
  );
  assert.deepEqual(timeDifference("Asia/Tokyo", "Asia/Seoul", winter), {
    minutes: 0,
    label: "0 ч",
  });
  assert.equal(
    timeDifference("Pacific/Kiritimati", "Pacific/Honolulu", winter).minutes,
    1440,
  );
  assert.equal(
    timeDifference("Asia/Kathmandu", "UTC", winter).label,
    "+5:45 ч",
  );
  assert.equal(
    timeDifference("Asia/Kolkata", "Asia/Dhaka", winter).label,
    "−0:30 ч",
  );
});

test("each lesson uses its own start, including local daylight saving changes", () => {
  assert.equal(
    timeDifference("Europe/London", "Europe/Moscow", winter).minutes,
    -180,
  );
  assert.equal(
    timeDifference("Europe/London", "Europe/Moscow", summer).minutes,
    -120,
  );
  assert.equal(
    timeDifference("Europe/London", "UTC", "2026-03-29T00:59:00Z").minutes,
    0,
  );
  assert.equal(
    timeDifference("Europe/London", "UTC", "2026-03-29T01:00:00Z").minutes,
    60,
  );
  assert.equal(
    timeDifference("UTC", "Europe/London", "2026-03-29T02:00:00+01:00").minutes,
    -60,
  );
});

test("the editor uses the teacher's local time and skips nonexistent or ambiguous times", () => {
  assert.equal(
    lessonInstant("2026-01-16", "00:00", "Asia/Kathmandu"),
    Date.parse("2026-01-15T18:15:00Z"),
  );
  assert.equal(
    lessonInstant("2026-03-29", "02:00", "Europe/London"),
    Date.parse("2026-03-29T01:00Z"),
  );
  assert.ok(
    Number.isNaN(lessonInstant("2026-03-29", "01:30", "Europe/London")),
  );
  assert.ok(
    Number.isNaN(lessonInstant("2026-10-25", "01:30", "Europe/London")),
  );
  assert.equal(
    timeDifference("UTC", "UTC", lessonInstant("", "", "UTC")),
    undefined,
  );
  assert.equal(timeDifference("Invalid/Zone", "UTC", summer), undefined);
});
