// core/targets.js: each node's target time, the pace BONEYARD > TIMES judges it against and the brain's node length.
// Pure, 0 GB.

/**
 * The pace BONEYARD > TIMES judges each node against: the reference run's win in h:mm (runs/BENCHMARKS.md's
 * reference row, kept equal by tools/test-eye-theme.mjs). BitNodes 14 and 15 have no reference time: their
 * target is our best win from the playthrough rows, marked "(ours)".
 */
// The key order is the play order (brain/steps.js ORDER, 12 last): the TIMES page lists unplayed nodes in it. Keep it so.
export const TARGET_TIMES = {
  "1.1": "4:12",
  "4.1": "17:23",
  "3.1": "13:05",
  "3.2": "14:35",
  "3.3": "13:30",
  "5.1": "8:03",
  "15.1": "3:26 (ours)",
  "8.1": "13:39",
  "8.2": "13:10",
  "10.1": "12:00",
  "10.2": "11:32",
  "10.3": "14:49",
  "1.2": "8:09",
  "1.3": "7:02",
  "4.2": "16:29",
  "4.3": "15:44",
  "14.1": "2:49 (ours)",
  "13.1": "16:28",
  "6.1": "11:04",
  "7.1": "17:42",
  "11.1": "14:59",
  "2.1": "4:18",
  "2.2": "4:03",
  "2.3": "4:08",
  "9.1": "32:30",
  "9.2": "26:00",
  "9.3": "22:19",
  "5.2": "6:58",
  "5.3": "5:29",
  "15.2": "2:29 (ours)",
  "15.3": "2:07 (ours)",
  "11.2": "13:57",
  "11.3": "15:15",
  "13.2": "14:21",
  "13.3": "13:24",
  "14.2": "2:14 (ours)",
  "14.3": "2:07 (ours)",
  "6.2": "11:54",
  "6.3": "10:43",
  "7.2": "17:17",
  "7.3": "15:25",
  "8.3": "13:22",
  "12.1": "4:41",
  "12.2": "5:16",
  "12.3": "5:44",
};
/** h:mm (an "(ours)" mark may follow) -> hours; "" -> null. */
export function hoursFromClock(text) {
  if (!/^\d+:\d\d\b/.test(text)) {
    return null;
  }
  const parts = text.split(":");
  const wholeHours = Number(parts[0]);
  const minutes = Number(parts[1].slice(0, 2));
  return wholeHours + minutes / 60;
}
