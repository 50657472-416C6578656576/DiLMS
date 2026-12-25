const formatters = new Map<string, Intl.DateTimeFormat>();

// Compare both clocks at the same instant, including the calendar date.
// The two local dates can differ even when the clock readings are identical.
function offset(zone: string, instant: number) {
  let formatter = formatters.get(zone);
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat("en-GB", {
        timeZone: zone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      });
    } catch (e) {
      // A newer IANA zone may not yet be recognised by the browser.
      if (e instanceof RangeError) return NaN;
      throw e;
    }
    formatters.set(zone, formatter);
  }
  const fields = Object.fromEntries(
    formatter
      .formatToParts(instant)
      .map(({ type, value }) => [type, Number(value)]),
  );
  return (
    Date.UTC(
      fields.year,
      fields.month - 1,
      fields.day,
      fields.hour,
      fields.minute,
    ) /
      60000 -
    Math.floor(instant / 60000)
  );
}

export function timeDifference(
  studentZone: string,
  teacherZone: string,
  at: string | number = Date.now(),
) {
  const instant = typeof at === "number" ? at : Date.parse(at);
  if (!Number.isFinite(instant)) return;
  const minutes = offset(studentZone, instant) - offset(teacherZone, instant);
  return formatDifference(minutes);
}

export function formatDifference(minutes: number) {
  if (!Number.isFinite(minutes)) return;
  const magnitude = Math.abs(minutes);
  const sign = minutes < 0 ? "−" : minutes > 0 ? "+" : "";
  const fraction =
    magnitude % 60 ? ":" + String(magnitude % 60).padStart(2, "0") : "";
  return {
    minutes,
    label: sign + Math.floor(magnitude / 60) + fraction + " ч",
  };
}

// A date and time typed in the editor belong to the teacher, not the device.
// As in schedule.instant, reject a skipped or ambiguous wall clock time.
export function lessonInstant(day: string, time: string, zone: string) {
  const wall = Date.parse(day + "T" + time + "Z");
  if (!Number.isFinite(wall)) return NaN;
  const dayMs = 86400000;
  const candidates = new Set([
    offset(zone, wall - dayMs),
    offset(zone, wall + dayMs),
  ]);
  const valid = [...candidates].filter(
    (minutes) =>
      Number.isFinite(minutes) &&
      offset(zone, wall - minutes * 60000) === minutes,
  );
  return valid.length === 1 ? wall - valid[0] * 60000 : NaN;
}
