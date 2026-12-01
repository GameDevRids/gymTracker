// Fictional demo-gym data for browser runs against the fake Supabase (which has empty tables):
// installDemoApi(context) answers the list endpoints the app loads at startup, so pages have
// members, plans, payments and expiring plans to draw. Nothing here is real data.
const NAMES = ["Aarav Sharma", "Ananya Iyer", "Vivaan Patel", "Diya Nair", "Aditya Rao", "Isha Kulkarni", "Arjun Mehta", "Saanvi Joshi", "Reyansh Shah", "Aadhya Deshmukh", "Krishna Reddy", "Myra Kapoor", "Ishaan Verma", "Sara Fernandes", "Atharv Singh", "Kiara Menon", "Kabir Chawla", "Anvi Gupta", "Rohan Shetty", "Pari Bansal", "Dev Malhotra", "Aanya Mishra", "Neil Thomas", "Tara Jadhav", "Yash Agarwal", "Mira Sinha", "Ritvik Das", "Nisha Pillai", "Omkar Pawar", "Zara Khan", "Samar Banerjee", "Avni Rao", "Kunal Arora", "Rhea D'Souza", "Dhruv Jain", "Meera Subramanian", "Ayaan Ghosh", "Pooja Naik", "Siddharth Bose", "Ira Chavan"];
// Days from today to each member's plan end, cycling: some ended long ago, some soon, most running.
const ENDS = [-90, -32, -14, -5, -2, 0, 2, 4, 6, 20, 45, 70];
const uuid = (kind, index) => `00000000-0000-4000-80${kind}0-${String(index).padStart(12, "0")}`;
const PLAN = { id: uuid(1, 1), name: "Monthly Strength", duration_days: 30, price: 1800, status: "active" };
const GYM_ID = "00000000-0000-4000-8000-0000000000e2";

const iso = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

function status(days) {
    if (days < -60) return "old";
    if (days < -3) return "lapsed";
    if (days < 0) return "in_grace";
    return days <= 7 ? "expiring" : "active";
}

export function demoData() {
    const members = NAMES.map((name, index) => {
        const days = ENDS[index % ENDS.length];
        const memberStatus = status(days);
        const due = index % 5 === 3 ? 600 : 0;
        const membership = { id: uuid(2, index), member_id: uuid(3, index), plan_id: PLAN.id, plan_name: PLAN.name, start_date: iso(days - 30), end_date: iso(days), created_at: `${iso(days - 30)}T09:00:00Z`, effective_status: memberStatus === "old" || memberStatus === "lapsed" ? "expired" : "active", status: "active", grace_days: 3 };
        return {
            id: uuid(3, index), member_code: `GYM${String(index + 1).padStart(3, "0")}`, full_name: name, phone: `98${String(10000000 + index * 7919).slice(0, 8)}`,
            whatsapp_opt_in: index % 3 !== 0, created_at: `${iso(days - 30)}T09:00:00Z`, updated_at: `${iso(-1)}T09:00:00Z`, status: "active",
            member_status: memberStatus, membership_status: membership.effective_status,
            status_detail: memberStatus === "expiring" ? { days_left: days } : memberStatus === "in_grace" ? { ended_on: iso(days), grace_until: iso(days + 3) } : { ended_on: iso(days) },
            billing: { billed: 1800, paid: 1800 - due }, current_membership: membership, photo_status: "none", follow_up_status: "pending"
        };
    });
    const memberships = members.map((member) => member.current_membership);
    const expiring = members.filter((member) => ["expiring", "in_grace"].includes(member.member_status)).map((member) => {
        const membership = member.current_membership;
        const days = Math.round((Date.parse(membership.end_date) - Date.parse(iso(0))) / 86400000);
        return { ...membership, days_left: days, member_status: member.member_status, grace_days_left: member.member_status === "in_grace" ? 3 + days : 0, grace_until: iso(days + 3), grace_days: 3, remindable: days <= 3, reminded_at: null, member: { id: member.id, full_name: member.full_name, phone: member.phone, whatsapp_opt_in: member.whatsapp_opt_in } };
    });
    const payments = members.slice(0, 12).map((member, index) => ({ id: uuid(4, index), member_id: member.id, membership_id: member.current_membership.id, amount: 1800, paid_on: iso(-index), created_at: `${iso(-index)}T10:00:00Z`, method: "upi", kind: "plan", status: "paid", receipt_number: `R-${100 + index}`, member: { id: member.id, full_name: member.full_name } }));
    const counts = members.reduce((all, member) => ({ ...all, [member.member_status]: (all[member.member_status] || 0) + 1 }), {});
    const summary = {
        total_members: members.length, new_members_this_month: 6, active_members: counts.active || 0, collected_this_month: 21600, collected_all_time: 98400, outstanding_total: 4800,
        members_with_balance: 8, inactive_members: 5, expiring_in_7_days: counts.expiring || 0, enquiries_due: 0, status_counts: counts,
        months: ["07", "08", "09", "10", "11", "12"].map((month, index) => ({ month: `2026-${month}`, collected: [12000, 15600, 14400, 19800, 21600, 9000][index], members: [28, 31, 34, 36, 40, 40][index], outstanding: 0 })),
        active_by_plan: [{ plan_name: PLAN.name, count: 30 }]
    };
    return { members, memberships, expiring, payments, summary };
}

/** Answers the gym's list endpoints with the demo data; everything else goes to the real server. */
export async function installDemoApi(context, { method = "member_qr" } = {}) {
    const { members, memberships, expiring, payments, summary } = demoData();
    const ok = (route, data, extra = {}) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "success", data, ...extra }) });
    const page = (key, rows) => ({ [key]: rows, pagination: { page: 1, limit: 100, total: rows.length, totalPages: 1 } });
    await context.route(/\/api\//, (route) => {
        const { pathname } = new URL(route.request().url());
        if (route.request().method() !== "GET") return route.fallback();
        if (pathname === "/api/members") return ok(route, page("members", members), { total: members.length });
        if (pathname === "/api/memberships") return ok(route, page("memberships", memberships), { total: memberships.length });
        if (pathname === "/api/memberships/expiring") return ok(route, expiring);
        if (pathname === "/api/memberships/lapsed") return ok(route, []);
        if (pathname === "/api/payments") return ok(route, { payments, month_total: 21600, pagination: { page: 1, limit: 100, total: payments.length, totalPages: 1 } });
        if (pathname === "/api/plans") return ok(route, { plans: [PLAN], pagination: { page: 1, limit: 100, total: 1, totalPages: 1 } }, { total: 1 });
        const own = /^\/api\/members\/([^/]+)\/memberships$/.exec(pathname);
        if (own) return ok(route, memberships.filter((membership) => membership.member_id === own[1]));
        if (pathname === "/api/summary") return ok(route, summary);
        if (pathname === "/api/attendance") return ok(route, []);
        if (pathname === "/api/gym-settings/attendance") return ok(route, { checkin_method: method, can_edit: true });
        if (pathname === "/api/member-devices") return ok(route, []);
        return route.fallback();
    });
}

export { GYM_ID };
