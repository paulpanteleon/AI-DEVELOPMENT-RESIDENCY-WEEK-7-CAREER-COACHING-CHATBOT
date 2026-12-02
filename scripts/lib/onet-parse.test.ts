import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseTable,
  toJobZoneMap,
  toOccupations,
  toRatings,
  toRelated,
  toTasks,
} from "./onet-parse";

test("parseTable handles BOM, CRLF and trailing blank lines", () => {
  const text = "﻿O*NET-SOC Code\tTitle\r\n11-1011.00\tChief Executives\r\n\r\n";
  const rows = parseTable(text);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]["O*NET-SOC Code"], "11-1011.00");
  assert.equal(rows[0]["Title"], "Chief Executives");
});

test("parseTable returns empty array for empty input", () => {
  assert.deepEqual(parseTable(""), []);
});

test("toOccupations dedupes and keeps description", () => {
  const rows = parseTable(
    "O*NET-SOC Code\tTitle\tDescription\n" +
      "15-1252.00\tSoftware Developers\tDevelop software.\n" +
      "15-1252.00\tSoftware Developers\tDuplicate.\n",
  );
  const occ = toOccupations(rows);
  assert.equal(occ.length, 1);
  assert.equal(occ[0].description, "Develop software.");
  assert.equal(occ[0].job_zone, null);
});

test("toJobZoneMap maps codes to numeric zones", () => {
  const rows = parseTable("O*NET-SOC Code\tJob Zone\n29-1141.00\t4\n35-3023.00\t1\n");
  const map = toJobZoneMap(rows);
  assert.equal(map.get("29-1141.00"), 4);
  assert.equal(map.get("35-3023.00"), 1);
});

test("toRatings keeps only Importance and Interest scales", () => {
  const rows = parseTable(
    "O*NET-SOC Code\tElement ID\tElement Name\tScale ID\tScale Name\tData Value\n" +
      "15-1252.00\t2.A.1.a\tReading Comprehension\tIM\tImportance\t4.12\n" +
      "15-1252.00\t2.A.1.a\tReading Comprehension\tLV\tLevel\t5.50\n" +
      "15-1252.00\t1.B.1.a\tRealistic\tOI\tOccupational Interest\t2.00\n",
  );
  const skills = toRatings(rows, "skills");
  assert.equal(skills.length, 2);
  assert.equal(skills[0].scale_id, "IM");
  assert.equal(skills[0].data_value, 4.12);
  assert.equal(skills[0].dimension, "skills");
  assert.equal(skills[1].scale_id, "OI");
});

test("toTasks skips rows without a numeric task id", () => {
  const rows = parseTable(
    "O*NET-SOC Code\tTask ID\tTask\tTask Type\n" +
      "29-1141.00\t1001\tExamine patients.\tCore\n" +
      "29-1141.00\tabc\tBad id.\tCore\n",
  );
  const tasks = toTasks(rows);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].task_id, 1001);
  assert.equal(tasks[0].task_type, "Core");
});

test("toRelated dedupes on code pair", () => {
  const rows = parseTable(
    "O*NET-SOC Code\tTitle\tRelated O*NET-SOC Code\tRelated Title\tRO Index\tRelatedness Tier\n" +
      "29-1171.00\tNurse Practitioners\t29-1171.00\tNurse Practitioners\t1\tPrimary-Short\n" +
      "29-1171.00\tNurse Practitioners\t29-1171.00\tNurse Practitioners\t1\tPrimary-Short\n" +
      "29-1171.00\tNurse Practitioners\t29-1071.00\tPhysician Assistants\t2\tPrimary-Long\n",
  );
  const related = toRelated(rows);
  assert.equal(related.length, 2);
  assert.equal(related[1].ro_index, 2);
});
