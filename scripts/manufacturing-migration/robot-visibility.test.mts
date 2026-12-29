// Robot show/hide settings on the complete schema, in isolated PostgreSQL/WASM.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createSchemaDatabase } from "./pglite-fixture.mts";

const { db, sql } = await createSchemaDatabase();
after(() => db.close());

const ADMIN = "00000000-0000-4000-8000-000000000190", MACHINIST = "00000000-0000-4000-8000-000000000191", PENDING = "00000000-0000-4000-8000-000000000192";
for (const [id, name, approved, role] of [[ADMIN, "Alex A.", true, "admin"], [MACHINIST, "Sam M.", true, "machinist"], [PENDING, "Pat P.", false, "admin"]] as const) {
  await sql("insert into auth.users(id, email) values($1, $2)", [id, `${name[0]}@example.test`]);
  await sql("update public.profiles set display_name=$2, approved=$3, role=$4 where id=$1", [id, name, approved, role]);
}
type Robot = { code: string; name: string | null; hidden: boolean; changed_by: string };
const set = (actor: string, code: string, name: string | null, hidden: boolean | null) =>
  sql<{ robot: Robot }>("select public.manufacturing_set_robot($1,$2,$3,$4) robot", [actor, code, name, hidden]);
const settings = async () => (await sql<{ robots: Robot[] }>("select public.manufacturing_robot_settings() robots"))[0].robots
  .map(({ code, name, hidden, changed_by }) => ({ code, name, hidden, changed_by }));
const version = async () => (await sql<{ version: string }>("select public.manufacturing_data_version() \"version\""))[0].version;

test("settings are refused while writes are off", async () => {
  await sql("update manufacturing.write_control set enabled=false");
  await assert.rejects(set(ADMIN, "26C", null, true), /writes are disabled/);
  await sql("update manufacturing.write_control set enabled=true");
});

test("an administrator hides, renames, and shows a robot, and every change refreshes the app", async () => {
  assert.deepEqual(await settings(), []);
  const first = await version();
  await set(ADMIN, "26C", null, true);
  const second = await version();
  assert.notEqual(second, first);
  assert.deepEqual(await settings(), [{ code: "26C", name: null, hidden: true, changed_by: "Alex A." }]);
  await set(ADMIN, "26C", "Poot Horse", null);
  assert.deepEqual(await settings(), [{ code: "26C", name: "Poot Horse", hidden: true, changed_by: "Alex A." }], "a rename leaves it hidden");
  await set(ADMIN, "26C", null, false);
  await set(ADMIN, "26C", null, false);
  assert.deepEqual(await settings(), [{ code: "26C", name: "Poot Horse", hidden: false, changed_by: "Alex A." }]);
  assert.notEqual(await version(), second);
});

test("only approved administrators may change a robot, and bad values are refused", async () => {
  for (const actor of [MACHINIST, PENDING, "00000000-0000-4000-8000-000000000199"]) await assert.rejects(set(actor, "27A", null, true), /Approved administrator required/);
  await assert.rejects(set(ADMIN, "27A", null, null), /Nothing to change/);
  await assert.rejects(set(ADMIN, "27'A", null, true), /check constraint/);
  await assert.rejects(set(ADMIN, "27A", " ", null), /check constraint/);
  assert.equal((await settings()).length, 1);
});

test("browsers cannot read or change the settings directly", async () => {
  for (const role of ["anon", "authenticated"]) {
    const [access] = await sql(`select has_table_privilege('${role}','manufacturing.robots','select') t,
      has_function_privilege('${role}','public.manufacturing_set_robot(uuid,text,text,boolean)','execute') s,
      has_function_privilege('${role}','public.manufacturing_robot_settings()','execute') r`);
    assert.deepEqual(access, { t: false, s: false, r: false });
  }
});
