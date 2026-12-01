// Polish pass: the shared API cache, the "Get started" line, saved member names.
import test from "node:test";
import assert from "node:assert/strict";

globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { apiClient, clearApiCache } = await import("../../assets/js/api/apiClient.js");
const { slimSummary } = await import("../../assets/js/modules/setupChecklist.js");
const { titleCaseName } = await import("../../assets/js/utils.js");

// ---------- API cache ----------

function fakeFetch(handler = () => ({ ok: true })) {
    const calls = [];
    globalThis.fetch = async (url, options = {}) => {
        calls.push(`${options.method || "GET"} ${new URL(url).pathname}`);
        return new Response(JSON.stringify({ status: "success", data: handler(url) }), { status: 200, headers: { "content-type": "application/json" } });
    };
    return calls;
}

test("callers of the same GET share one request, and a second read within 30 s reuses it", async () => {
    clearApiCache();
    const calls = fakeFetch();
    const [a, b] = await Promise.all([apiClient.get("/api/summary", { params: { months: 6 } }), apiClient.get("/api/summary", { params: { months: 6 } })]);
    await apiClient.get("/api/summary", { params: { months: 6 } });
    assert.deepEqual(calls, ["GET /api/summary"]);
    a.data.mutated = true;
    assert.equal(b.data.mutated, undefined, "each caller gets its own copy");
});

test("a different query is a different request", async () => {
    clearApiCache();
    const calls = fakeFetch();
    await apiClient.get("/api/payments", { params: { page: 1 } });
    await apiClient.get("/api/payments", { params: { page: 2 } });
    assert.equal(calls.length, 2);
});

test("a successful change (payment, renewal, check-in) makes the next read ask the server again", async () => {
    clearApiCache();
    const calls = fakeFetch();
    await apiClient.get("/api/members");
    await apiClient.post("/api/payments", { amount: 1 });
    await apiClient.get("/api/members");
    assert.deepEqual(calls, ["GET /api/members", "POST /api/payments", "GET /api/members"]);
});

test("fresh: true always asks the server (pollers), and a failed read is not kept", async () => {
    clearApiCache();
    const calls = fakeFetch();
    await apiClient.get("/api/member-devices", { fresh: true });
    await apiClient.get("/api/member-devices", { fresh: true });
    assert.equal(calls.length, 2);
    let fail = true;
    globalThis.fetch = async () => (fail ? new Response("{}", { status: 500, headers: { "content-type": "application/json" } }) : new Response(JSON.stringify({ data: 1 }), { status: 200, headers: { "content-type": "application/json" } }));
    await assert.rejects(apiClient.get("/api/plans"));
    fail = false;
    assert.equal((await apiClient.get("/api/plans")).data, 1);
});

// ---------- Get started line ----------

const steps = (done) => ["Add your UPI ID", "Add your gym's phone number", "Create your membership plans", "Add your members", "Record a payment", "Record a check-in"].map((title, index) => ({ title, done: done.includes(index) }));

test("Get started lists the steps left: 1, 2 and 3 steps", () => {
    assert.equal(slimSummary(steps([0, 1, 2, 3, 4])), "1 step left: Record a check-in");
    assert.equal(slimSummary(steps([0, 1, 2, 3])), "2 steps left: Record a payment · Record a check-in");
    assert.equal(slimSummary(steps([2, 3, 4])), "3 steps left: Add your UPI ID · Add your gym's phone number · +1 more");
    assert.equal(slimSummary(steps([])), "6 steps left: Add your UPI ID · Add your gym's phone number · +4 more");
});

// ---------- Member names ----------

test("names get a capital on each word, keep particles and D'Souza, and keep the rest as typed", () => {
    const cases = {
        "  riya   sharma ": "Riya Sharma",
        "maria de souza": "Maria de Souza",
        "de souza": "De Souza",
        "rhea d'souza": "Rhea D'Souza",
        "Rhea D'Souza": "Rhea D'Souza",
        "o'brien": "O'Brien",
        "anne-marie rao": "Anne-Marie Rao",
        "mcDonald": "McDonald",
        "ARJUN MEHTA": "ARJUN MEHTA",
        "": ""
    };
    for (const [input, expected] of Object.entries(cases)) assert.equal(titleCaseName(input), expected, input);
});
