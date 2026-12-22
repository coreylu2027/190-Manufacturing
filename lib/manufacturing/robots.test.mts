import assert from "node:assert/strict";
import test from "node:test";
import { applyRobotVisibility, defaultRobotName, type RobotSettings } from "./robots.ts";

const hide = (code: string): RobotSettings => ({ code, name: null, hidden: true, changed_by: "Alex A.", changed_at: "2026-12-21T00:00:00Z" });

// 2026 V3, then two versions of the 2027 robot that share one part-number prefix.
const rows = {
  assemblies: [
    { id: 1, assembly_number: "A-190B-261000", subsystem_name: "Intake" }, { id: 2, assembly_number: "A-190A-271000", subsystem_name: "Intake" },
    { id: 3, assembly_number: "A-190A-272000", subsystem_name: "Intake" }, { id: 4, assembly_number: "A-00-0042" },
  ],
  parts: [
    { id: 10, part_number: "P-190B-260001" }, { id: 11, part_number: "P-190A-270001" }, { id: 12, part_number: "P-190A-270002" },
    { id: 13, part_number: "WCP-0215", cots: true }, { id: 14, part_number: "P-190B-260002" }, { id: 15, part_number: "WCP-0300", cots: true },
  ],
  requirements: [
    { id: 100, part_id: 10, assembly_id: 1, source_root: "A-190B-261000", source_document: "A-26C-0004 Intake" },
    // Purchased and imported-subassembly parts follow the robot whose root assembly uses them.
    { id: 101, part_id: 13, assembly_id: 1, source_root: "A-190B-261000", source_document: "A-26C-0004 Intake" },
    { id: 102, part_id: 15, assembly_id: 4, source_root: "A-190B-261000", source_document: "Configurable Roller" },
    { id: 103, part_id: 14, assembly_id: 1, source_root: "A-190B-261000", source_document: "A-26C-0004 Intake", obsolete: true, active_in_bom: false },
    { id: 200, part_id: 11, assembly_id: 2, source_root: "A-190A-271000", source_document: "A-27A-0001" },
    { id: 201, part_id: 13, assembly_id: 2, source_root: "A-190A-271000", source_document: "A-27A-0001" },
    { id: 300, part_id: 12, assembly_id: 3, source_root: "A-190A-272000", source_document: "A-27B-0001" },
  ],
  operations: [
    { id: 1, requirement_id: 100, status: "In Progress", active_in_routing: true }, { id: 2, requirement_id: 103, status: "Complete", active_in_routing: false },
    { id: 3, requirement_id: 200, status: "Ready", active_in_routing: true }, { id: 4, requirement_id: 300, status: "Ready", active_in_routing: true },
  ],
  finishing: [{ id: 1, requirement_id: 100 }, { id: 2, requirement_id: 200 }],
};
const ids = (list: Array<{ id: number }>) => list.map(({ id }) => id);

test("each version is its own robot, even when versions share a part-number prefix", () => {
  const { robots, rows: shown } = applyRobotVisibility(rows, []);
  assert.deepEqual(robots.map(({ code, name, hidden, parts, inProgress }) => ({ code, name, hidden, parts, inProgress })), [
    { code: "27B", name: "2027 V2", hidden: false, parts: 1, inProgress: 0 },
    { code: "27A", name: "2027 V1", hidden: false, parts: 2, inProgress: 0 },
    { code: "26C", name: "2026 V3", hidden: false, parts: 3, inProgress: 1 },
  ]);
  assert.deepEqual(robots[2].assemblies, [{ number: "A-190B-261000", name: "Intake", document: "A-26C-0004 Intake", parts: 3 }]);
  assert.equal(shown, rows);
});

test("hiding a robot removes every row it owns, whatever its state, and no other robot's", () => {
  const { rows: shown, robots, hiddenRequirementIds, hiddenPartIds } = applyRobotVisibility(rows, [hide("26C")]);
  assert.deepEqual(ids(shown.requirements), [200, 201, 300]);
  assert.deepEqual([ids(shown.operations), ids(shown.finishing)], [[3, 4], [2]]);
  assert.deepEqual(hiddenRequirementIds, [100, 101, 102, 103]);
  assert.deepEqual(hiddenPartIds.sort(), [10, 14, 15], "WCP-0215 is still on a shown robot");
  assert.equal(robots.find(({ code }) => code === "26C")?.hidden, true, "still listed, so it can be shown again");
  assert.deepEqual(ids(applyRobotVisibility(rows, [hide("27A")]).rows.requirements), [100, 101, 102, 103, 300]);
});

test("rows whose document has no version use the season in their numbers, then a shared group", () => {
  const group = (requirement: object, partNumber: string) => applyRobotVisibility({
    assemblies: [{ id: 1, assembly_number: "Loose parts" }], parts: [{ id: 1, part_number: partNumber }],
    requirements: [{ id: 1, part_id: 1, assembly_id: 1, ...requirement }], operations: [], finishing: [],
  }, []).robots[0].code;
  assert.equal(group({ source_root: "A-190B-261131", source_document: "Swerve" }, "WCP-1"), "190B-26");
  assert.equal(group({ source_document: "A-26C-0009" }, "WCP-1"), "26C");
  assert.equal(group({}, "p-190a-270100"), "190A-27");
  assert.equal(group({}, "WCP-1"), "other");
  assert.deepEqual(["26C", "27A", "190B-26", "other"].map(defaultRobotName), ["2026 V3", "2027 V1", "190B-26", "Other parts"]);
});
