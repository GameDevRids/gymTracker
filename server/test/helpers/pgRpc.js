// Supabase RPC calls answered by the real migrated functions in PGlite: in process (pgRpcClient)
// or over HTTP like PostgREST (startFakePostgrest), for tests that load the whole app.
import http from "node:http";

/** Runs public.<name>(arg => value, …) and answers like supabase-js: { data, error }. */
export async function callRpc(db, name, args = {}) {
    if (!/^\w+$/.test(name)) return { data: null, error: { message: "bad function name" } };
    const keys = Object.keys(args);
    try {
        const result = await db.query(
            `SELECT * FROM public.${name}(${keys.map((key, index) => `${key} => $${index + 1}`).join(", ")})`,
            Object.values(args)
        );
        const columns = result.fields.map((field) => field.name);
        // A function returning one value (not a table) comes back as that value, as in PostgREST.
        const data = columns.length === 1 && columns[0] === name ? (result.rows[0]?.[name] ?? null) : result.rows;
        return { data, error: null };
    } catch (error) {
        return { data: null, error: { message: error.message, code: error.code } };
    }
}

export function pgRpcClient(db) {
    return { rpc: (name, args) => callRpc(db, name, args) };
}

/** An HTTP server for SUPABASE_URL: POST /rest/v1/rpc/<name> runs the function; all else is 404. */
export async function startFakePostgrest(db) {
    const server = http.createServer((request, response) => {
        let raw = "";
        request.on("data", (chunk) => { raw += chunk; });
        request.on("end", async () => {
            const match = /^\/rest\/v1\/rpc\/(\w+)/.exec(request.url);
            const { data, error } = match ? await callRpc(db, match[1], raw ? JSON.parse(raw) : {}) : { error: { message: "not found" } };
            response.writeHead(error ? (match ? 400 : 404) : 200, { "Content-Type": "application/json" });
            response.end(JSON.stringify(error || data));
        });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    return {
        url: `http://127.0.0.1:${server.address().port}`,
        close: () => new Promise((resolve) => server.close(resolve))
    };
}
