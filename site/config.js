// Everything you are likely to change lives here. Empty strings mean "not given yet":
// the matching block stays hidden on the page.

// Where the app is. "" = this same host (the homepage is at /, the app at /app). Every
// "Sign in", Terms and Privacy link uses it. Set a full https:// address only if the homepage moves
// to its own host (site/DEPLOY.md).
const APP_URL = "";

const SITE = {
    // TODO: public contact details. WhatsApp: digits only with country code, e.g. 91XXXXXXXXXX.
    contact: { whatsapp: "", email: "" },
    // TODO: about the founder.
    about: { founderName: "", city: "", founderNote: "" },

    pricing: {
        // false shows "planned prices, not final" under the cards.
        confirmed: false, // PROPOSED, owner must confirm
        // true shows "No setup fee. Cancel any time."
        noSetupFeeCancelAnytime: false, // PROPOSED, owner must confirm
        // Whole rupees. The yearly price is ten monthly payments.
        // The homepage's structured data (index.html, JSON-LD "offers") must match these:
        // server/test/seo.test.js fails until it does.
        plans: [
            { name: "Free", monthly: 0, yearly: 0, limit: "Up to 30 members" }, // owner's planned price, 2026-12-09
            { name: "Paid", monthly: 300, yearly: 3000, limit: "More than 30 members" } // ₹300/month per owner; name, yearly and limit PROPOSED
        ],
        // Every plan lists these. // PROPOSED, owner must confirm
        includes: ["Members, plans and renewals", "Payments, dues and receipts", "QR check-in", "One-tap WhatsApp reminders", "Reports and Excel download"]
    }
};
