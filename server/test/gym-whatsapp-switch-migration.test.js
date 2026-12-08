// Runs migration 029 in real Postgres (PGlite): the gym switch for automatic WhatsApp reminders
// (owner only, who and when recorded), STOP sticking for members never asked, existing consent
// left as it was, and one-tap logging allowed unless the member stopped.
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { applyMigration, createMigratedDatabase, migrationFiles } from "./helpers/database.js";
import { whatsappStopped } from "../../assets/js/memberStatus.js";

const MIGRATION = "029_gym_whatsapp_switch_and_stop_only.sql";
const ownerA = "00000000-0000-4000-8000-00000000000a";
const staffA = "00000000-0000-4000-8000-00000000005a";
const ownerB = "00000000-0000-4000-8000-00000000000b";
const gymA = "00000000-0000-4000-8000-0000000000a1";
const gymB = "00000000-0000-4000-8000-0000000000b1";
let db;
let agreed;
let refused;
let neverAsked;

async function addMember(gymId, name, phone) {
    const { rows } = await db.query(
        "INSERT INTO public.members (gym_id, member_code, full_name, phone) VALUES ($1, $2, $3, $4) RETURNING id",
        [gymId, `GP-${phone}`, name, phone]
    );
    return rows[0].id;
}
const setConsent = (gymId, memberId, optIn, source = "staff_form", by = ownerA) => db.query(
    "SELECT * FROM public.gympulse_set_member_whatsapp_consent($1, $2, $3, $4, $5)", [gymId, memberId, optIn, source, by]);
const member = async (id) => (await db.query("SELECT whatsapp_opt_in, whatsapp_opt_in_at, whatsapp_opt_out_at FROM public.members WHERE id = $1", [id])).rows[0];
const events = async (id) => (await db.query("SELECT action, source FROM public.member_consent_events WHERE member_id = $1 AND channel = 'whatsapp' ORDER BY created_at", [id])).rows;
const setSwitch = (gymId, userId, enabled) => db.query("SELECT * FROM public.gympulse_set_whatsapp_auto($1, $2, $3)", [gymId, userId, enabled]);
const settings = async (gymId) => (await db.query("SELECT whatsapp_auto_enabled, whatsapp_auto_confirmed_by, whatsapp_auto_confirmed_at FROM public.gym_settings WHERE gym_id = $1", [gymId])).rows[0];
const logWelcome = (gymId, memberId) => db.query(
    "INSERT INTO public.whatsapp_messages (gym_id, member_id, reminder_type, channel, status) VALUES ($1, $2, 'welcome', 'wa_me', 'sent')", [gymId, memberId]);
let before029;

before(async () => {
    const previous = migrationFiles().filter((name) => name < MIGRATION).at(-1);
    db = await createMigratedDatabase({ upTo: previous });
    await db.exec(`
        INSERT INTO auth.users (id, email) VALUES ('${ownerA}', 'a@example.test'), ('${staffA}', 's@example.test'), ('${ownerB}', 'b@example.test');
        INSERT INTO public.gyms (id, name, owner_user_id) VALUES ('${gymA}', 'Gym A', '${ownerA}'), ('${gymB}', 'Gym B', '${ownerB}');
        INSERT INTO public.gym_users (gym_id, user_id, role) VALUES ('${gymA}', '${ownerA}', 'owner'), ('${gymA}', '${staffA}', 'staff'), ('${gymB}', '${ownerB}', 'owner');
    `);
    // Members as they exist before 029: one agreed, one agreed then withdrew, one never asked.
    agreed = await addMember(gymA, "Riya Shah", "9876500001");
    await setConsent(gymA, agreed, true, "member_desk");
    refused = await addMember(gymA, "Dev Rao", "9876500002");
    await setConsent(gymA, refused, true);
    await setConsent(gymA, refused, false, "member_reply_stop", null);
    neverAsked = await addMember(gymA, "Aisha Khan", "9876500003");
    before029 = { agreed: await member(agreed), refused: await member(refused), neverAsked: await member(neverAsked), events: (await db.query("SELECT count(*)::int AS n FROM public.member_consent_events")).rows[0].n };
    await applyMigration(db, MIGRATION);
    await applyMigration(db, MIGRATION); // idempotent
});

test("existing members keep exactly the consent state and history they had", async () => {
    assert.deepEqual(await member(agreed), before029.agreed);
    assert.deepEqual(await member(refused), before029.refused);
    assert.deepEqual(await member(neverAsked), before029.neverAsked);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM public.member_consent_events")).rows[0].n, before029.events);
    assert.equal(whatsappStopped(await member(agreed)), false);
    assert.equal(whatsappStopped(await member(refused)), true);
    assert.equal(whatsappStopped(await member(neverAsked)), false, "no recorded choice is not stopped");
});

test("STOP from a member never asked is recorded, so it sticks; a second STOP adds nothing", async () => {
    const id = await addMember(gymA, "Kabir Mehta", "9876500004");
    await setConsent(gymA, id, false, "member_reply_stop", null);
    const after = await member(id);
    assert.equal(after.whatsapp_opt_in, false);
    assert.ok(after.whatsapp_opt_out_at instanceof Date);
    assert.equal(whatsappStopped(after), true);
    assert.deepEqual(await events(id), [{ action: "withdrawn", source: "member_reply_stop" }]);
    await setConsent(gymA, id, false, "member_reply_stop", null);
    assert.equal((await events(id)).length, 1);
    assert.deepEqual(await member(id), after);
});

test("the gym switch: off by default; on records who and when; off keeps it; on again records again", async () => {
    assert.equal((await settings(gymA))?.whatsapp_auto_enabled ?? false, false);
    const { rows } = await setSwitch(gymA, ownerA, true);
    assert.equal(rows[0].whatsapp_auto_enabled, true);
    assert.equal(rows[0].whatsapp_auto_confirmed_by, ownerA);
    assert.ok(rows[0].whatsapp_auto_confirmed_at instanceof Date);
    const first = rows[0].whatsapp_auto_confirmed_at;
    await setSwitch(gymA, ownerA, true); // same value: nothing changes
    assert.deepEqual((await settings(gymA)).whatsapp_auto_confirmed_at, first);
    await setSwitch(gymA, ownerA, false);
    assert.deepEqual(await settings(gymA), { whatsapp_auto_enabled: false, whatsapp_auto_confirmed_by: ownerA, whatsapp_auto_confirmed_at: first });
    await setSwitch(gymA, ownerA, true);
    assert.equal((await settings(gymA)).whatsapp_auto_enabled, true);
});

test("switching off and on never re-enables a member who stopped", async () => {
    const stoppedBefore = await member(refused);
    await setSwitch(gymA, ownerA, false);
    await setSwitch(gymA, ownerA, true);
    assert.deepEqual(await member(refused), stoppedBefore);
    assert.equal(whatsappStopped(await member(refused)), true);
});

test("only the gym's owner can change the switch: not staff, not another gym's owner", async () => {
    const current = await settings(gymA);
    await assert.rejects(setSwitch(gymA, staffA, false), /Only the gym owner/);
    await assert.rejects(setSwitch(gymA, ownerB, false), /Only the gym owner/);
    await assert.rejects(setSwitch(gymA, null, false), /required/);
    assert.deepEqual(await settings(gymA), current);
});

test("the switch and its confirmation cannot be written directly, even by the server's own role", async () => {
    await assert.rejects(db.query("UPDATE public.gym_settings SET whatsapp_auto_enabled = false WHERE gym_id = $1", [gymA]), /gympulse_set_whatsapp_auto/);
    await assert.rejects(db.query("UPDATE public.gym_settings SET whatsapp_auto_confirmed_at = now() WHERE gym_id = $1", [gymA]), /gympulse_set_whatsapp_auto/);
    await assert.rejects(db.query("INSERT INTO public.gym_settings (gym_id, whatsapp_auto_enabled) VALUES ($1, true)", [gymB]), /gympulse_set_whatsapp_auto/);
    // Other settings still save as before, and a new row starts with the switch off.
    await db.query("UPDATE public.gym_settings SET whatsapp_auto_plan_ended = true WHERE gym_id = $1", [gymA]);
    await db.query("INSERT INTO public.gym_settings (gym_id, whatsapp_auto_renewal_due) VALUES ($1, true)", [gymB]);
    assert.equal((await settings(gymB)).whatsapp_auto_enabled, false);
});

test("signed-in users cannot call the function, and see only their own gym's switch", async () => {
    await db.exec(`SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub', '${ownerB}', false);`);
    try {
        await assert.rejects(setSwitch(gymB, ownerB, true), /permission denied/);
        const visible = (await db.query("SELECT gym_id FROM public.gym_settings")).rows.map((row) => row.gym_id);
        assert.deepEqual(visible, [gymB]);
        await assert.rejects(db.query("UPDATE public.gym_settings SET whatsapp_auto_renewal_due = false"), /permission denied/);
    } finally {
        await db.exec("RESET ROLE; SELECT set_config('request.jwt.claim.sub', '', false);");
    }
});

test("one-tap messages: allowed for members never asked and who agreed, refused once they stop, whatever the switch", async () => {
    await setSwitch(gymA, ownerA, false);
    await logWelcome(gymA, neverAsked);
    await logWelcome(gymA, agreed);
    await assert.rejects(logWelcome(gymA, refused), /asked not to get WhatsApp/);
    await assert.rejects(logWelcome(gymB, neverAsked), /asked not|foreign key/);
});

test("a STOP reply is final: staff cannot turn WhatsApp back on; a staff 'Do not message' can be undone", async () => {
    const replied = await addMember(gymA, "Zoya Khan", "9876500010");
    await setConsent(gymA, replied, false, "member_reply_stop", null);
    for (const source of ["staff_form", "member_desk", "enquiry", "csv_import"]) {
        await assert.rejects(setConsent(gymA, replied, true, source), /replied STOP/);
    }
    assert.equal(whatsappStopped(await member(replied)), true);
    assert.deepEqual(await events(replied), [{ action: "withdrawn", source: "member_reply_stop" }]);

    const markedByStaff = await addMember(gymA, "Meera Iyer", "9876500011");
    await setConsent(gymA, markedByStaff, false, "staff_form");
    assert.equal(whatsappStopped(await member(markedByStaff)), true);
    await setConsent(gymA, markedByStaff, true, "staff_form");
    assert.equal(whatsappStopped(await member(markedByStaff)), false);
});
