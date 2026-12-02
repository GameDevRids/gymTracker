// Everything you are likely to change lives here. Empty strings mean "not given yet":
// the matching block stays hidden on the page.

// The live app. Every "Sign in", "Create free account", Terms and Privacy link uses this.
const APP_URL = "https://gym-pulse-fz99.onrender.com";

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
        plans: [
            { name: "Free", monthly: 0, yearly: 0, limit: "Up to 30 members" }, // PROPOSED, owner must confirm
            { name: "Starter", monthly: 799, yearly: 7990, limit: "Up to 150 members" }, // PROPOSED, owner must confirm
            { name: "Pro", monthly: 1499, yearly: 14990, limit: "No member limit" } // PROPOSED, owner must confirm
        ],
        // Every plan lists these. // PROPOSED, owner must confirm
        includes: ["Members, plans and renewals", "Payments, dues and receipts", "QR check-in", "One-tap WhatsApp reminders", "Reports and Excel download"]
    }
};
