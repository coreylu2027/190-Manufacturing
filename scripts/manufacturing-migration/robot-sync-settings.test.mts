// Which robots the Onshape sync covers, on the complete schema, in isolated PostgreSQL/WASM.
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
await sql("update manufacturing.write_control set enabled=true");

type Robot = { id: string; name: string; prefixes: string[]; links: string[]; enabled: boolean; recheckAfter: string; changedBy: string };
const link = (document: string, element = "e1", host = "frc190.onshape.com") => `https://${host}/documents/${document}/w/b1/e/${element}`;
const OLD = { name: "2026 V3", prefixes: ["P-190B-26"], links: [link("a1"), link("a2")], enabled: true };
const NEW = { name: "2027 V1", prefixes: ["P-190A-27", "P-190B-26"], links: [link("a3")], enabled: true };
const save = async (robot: typeof OLD, id: string | null = null, actor = ADMIN) => (await sql<{ saved: { id: string } }>(
  "select public.manufacturing_save_sync_robot($1,$2,$3,$4,$5,$6) saved", [actor, id, robot.name, robot.prefixes, robot.links, robot.enabled]))[0].saved.id;
const robots = async () => (await sql<{ robots: Robot[] }>("select public.manufacturing_sync_robots() robots"))[0].robots;
const named = async (name: string) => (await robots()).find((robot) => robot.name === name)!;

test("an administrator saves each robot's prefixes and assemblies without touching the shop's data version", async () => {
  assert.deepEqual(await robots(), []);
  const version = async () => (await sql<{ version: string }>("select public.manufacturing_data_version() \"version\""))[0].version;
  const before = await version();
  await save(NEW);
  await save(OLD);
  assert.deepEqual((await robots()).map(({ name, prefixes, links, enabled, changedBy }) => ({ name, prefixes, links, enabled, changedBy })),
    [{ ...OLD, changedBy: "Alex A." }, { ...NEW, changedBy: "Alex A." }]);
  assert.equal(await version(), before);
});

test("assemblies are read again after a prefix change or a new link, and not after other edits", async () => {
  const { id, recheckAfter } = await named(OLD.name);
  await save({ ...OLD, enabled: false, links: [OLD.links[0]] }, id);
  assert.equal((await named(OLD.name)).recheckAfter, recheckAfter);
  await save(OLD, id);
  const relinked = (await named(OLD.name)).recheckAfter;
  assert.ok(relinked > recheckAfter);
  await save({ ...OLD, prefixes: ["P-190B-26", "P-190C-26"] }, id);
  assert.ok((await named(OLD.name)).recheckAfter > relinked);
  await save(OLD, id);
});

test("the sync can read when each root was last synced", async () => {
  await sql("insert into manufacturing.assemblies(assembly_number, last_synced_at) values('A-190B-26000', '2026-12-01T00:00:00Z')");
  const [{ state }] = await sql<{ state: Array<Record<string, unknown>> }>("select public.manufacturing_engineering_sync_state() state");
  assert.equal(new Date(String(state[0]["Last Synced At"])).toISOString(), "2026-12-01T00:00:00.000Z");
});

test("one name or assembly cannot belong to two robots", async () => {
  await assert.rejects(save({ ...NEW, name: "2026 v3", links: [link("a9")] }), /already named 2026 V3/);
  // The same tab is the same assembly whatever workspace, host, or configuration the link gives.
  const same = "https://cad.onshape.com/documents/a1/w/ffff/e/e1?configuration=x%3D1";
  await assert.rejects(save({ ...NEW, name: "Copy", links: [same] }), /already belongs to 2026 V3/);
  await assert.rejects(save({ ...NEW, name: "Copy", links: [link("a9"), link("a9")] }), /listed twice/);
  await save({ ...NEW, name: "Other tab", links: [link("a1", "e2")] });
  assert.equal((await robots()).length, 3);
});

test("links that would send the Onshape key anywhere else are refused", async () => {
  for (const bad of ["https://example.com/documents/a9/w/b1/e/e1", "https://evil-onshape.com/documents/a9/w/b1/e/e1", "https://onshape.com.example.com/documents/a9/w/b1/e/e1",
    "http://cad.onshape.com/documents/a9/w/b1/e/e1", "https://cad.onshape.com@example.com/documents/a9/w/b1/e/e1", "https://cad.onshape.com/documents/a9/v/b1/e/e1", `${link("a9")}\nhttps://example.com`]) {
    await assert.rejects(save({ ...NEW, name: "Bad", links: [bad] }), /Invalid Onshape assembly link/, bad);
  }
  for (const bad of [{ prefixes: [] }, { links: [] }, { name: " " }, { name: "a,b" }]) await assert.rejects(save({ ...NEW, name: "Bad", links: [link("a9")], ...bad }), /check constraint/);
  await assert.rejects(save({ ...NEW, name: "Bad", links: [link("a9")], prefixes: ["P 1"] }), /Invalid part-number prefix/);
});

test("removing a robot only stops its syncs, and saving a removed robot is refused", async () => {
  const { id } = await named("Other tab");
  for (let repeat = 0; repeat < 2; repeat++) await sql("select public.manufacturing_delete_sync_robot($1,$2)", [ADMIN, id]);
  assert.equal((await robots()).length, 2);
  await assert.rejects(save({ ...NEW, name: "Other tab", links: [link("a1", "e2")] }, id), /removed this robot/);
});

test("only approved administrators can change the settings, and browsers cannot reach them", async () => {
  const { id } = await named(OLD.name);
  for (const actor of [MACHINIST, PENDING]) {
    await assert.rejects(save(OLD, id, actor), /Approved administrator required/);
    await assert.rejects(sql("select public.manufacturing_delete_sync_robot($1,$2)", [actor, id]), /Approved administrator required/);
  }
  for (const role of ["anon", "authenticated"]) {
    const [access] = await sql(`select has_table_privilege('${role}','manufacturing.sync_robots','select') t,
      has_function_privilege('${role}','public.manufacturing_sync_robots()','execute') r,
      has_function_privilege('${role}','public.manufacturing_save_sync_robot(uuid,uuid,text,text[],text[],boolean)','execute') s,
      has_function_privilege('${role}','public.manufacturing_delete_sync_robot(uuid,uuid)','execute') d,
      has_function_privilege('${role}','public.manufacturing_engineering_sync_state()','execute') e`);
    assert.deepEqual(access, { t: false, r: false, s: false, d: false, e: false });
  }
});
