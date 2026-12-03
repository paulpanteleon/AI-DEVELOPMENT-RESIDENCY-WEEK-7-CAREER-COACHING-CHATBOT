import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseCsv,
  toJobZoneMap,
  toOccupations,
  toRatings,
  toRelated,
  toTasks,
} from "./onet-parse";

test("parseCsv handles BOM, CRLF and trailing blank lines", () => {
  const text = "﻿O*NET-SOC Code,Title\r\n11-1011.00,Chief Executives\r\n\r\n";
  const rows = parseCsv(text);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]["O*NET-SOC Code"], "11-1011.00");
  assert.equal(rows[0]["Title"], "Chief Executives");
});

test("parseCsv handles quoted fields with commas, quotes and newlines", () => {
  const text =
    'O*NET-SOC Code,Task\n' +
    '15-1252.00,"Design, build and test software, including ""unit"" tests."\n' +
    '29-1141.00,"Line one\nline two"\n';
  const rows = parseCsv(text);
  assert.equal(rows.length, 2);
  assert.equal(rows[0]["Task"], 'Design, build and test software, including "unit" tests.');
  assert.equal(rows[1]["Task"], "Line one\nline two");
});

test("parseCsv returns empty array for empty input", () => {
  assert.deepEqual(parseCsv(""), []);
});

test("toOccupations dedupes and keeps description", () => {
  const rows = parseCsv(
    "O*NET-SOC Code,Title,Description\n" +
      "15-1252.00,Software Developers,Develop software.\n" +
      "15-1252.00,Software Developers,Duplicate.\n",
  );
  const occ = toOccupations(rows);
  assert.equal(occ.length, 1);
  assert.equal(occ[0].description, "Develop software.");
  assert.equal(occ[0].job_zone, null);
});

test("toJobZoneMap maps codes to numeric zones", () => {
  const rows = parseCsv("O*NET-SOC Code,Title,Job Zone\n29-1141.00,Registered Nurses,4\n35-3023.00,Fast Food Workers,1\n");
  const map = toJobZoneMap(rows);
  assert.equal(map.get("29-1141.00"), 4);
  assert.equal(map.get("35-3023.00"), 1);
});

test("toRatings keeps only Importance and Interest scales", () => {
  const rows = parseCsv(
    "O*NET-SOC Code,Title,Element ID,Element Name,Scale ID,Scale Name,Data Value\n" +
      "15-1252.00,Software Developers,2.A.1.a,Reading Comprehension,IM,Importance,4.12\n" +
      "15-1252.00,Software Developers,2.A.1.a,Reading Comprehension,LV,Level,5.50\n" +
      "15-1252.00,Software Developers,1.B.1.a,Realistic,OI,Occupational Interest,2.00\n",
  );
  const skills = toRatings(rows, "skills");
  assert.equal(skills.length, 2);
  assert.equal(skills[0].scale_id, "IM");
  assert.equal(skills[0].data_value, 4.12);
  assert.equal(skills[0].dimension, "skills");
  assert.equal(skills[1].scale_id, "OI");
});

test("toTasks skips rows without a numeric task id", () => {
  const rows = parseCsv(
    "O*NET-SOC Code,Title,Task ID,Task,Task Type\n" +
      "29-1141.00,Registered Nurses,1001,Examine patients.,Core\n" +
      "29-1141.00,Registered Nurses,abc,Bad id.,Core\n",
  );
  const tasks = toTasks(rows);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].task_id, 1001);
  assert.equal(tasks[0].task_type, "Core");
});

test("toRelated dedupes on code pair and reads the Index column", () => {
  const rows = parseCsv(
    "O*NET-SOC Code,Title,Related O*NET-SOC Code,Related Title,Relatedness Tier,Index\n" +
      "29-1171.00,Nurse Practitioners,29-1171.00,Nurse Practitioners,Primary-Short,1\n" +
      "29-1171.00,Nurse Practitioners,29-1171.00,Nurse Practitioners,Primary-Short,1\n" +
      "29-1171.00,Nurse Practitioners,29-1071.00,Physician Assistants,Primary-Long,2\n",
  );
  const related = toRelated(rows);
  assert.equal(related.length, 2);
  assert.equal(related[1].ro_index, 2);
  assert.equal(related[1].related_onet_soc_code, "29-1071.00");
});
