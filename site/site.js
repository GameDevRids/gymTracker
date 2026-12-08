// Fills the page from config.js. Runs before the kit's module scripts.
(() => {
    const $ = (selector) => document.querySelectorAll(selector);

    $("[data-app]").forEach((link) => { link.href = APP_URL + link.dataset.app; });

    const { whatsapp, email } = SITE.contact;
    const values = {
        whatsapp: whatsapp && `https://wa.me/${whatsapp.replace(/\D/g, "")}`,
        email: email && `mailto:${email}`,
        ...SITE.about
    };
    // A block is shown only when config.js has its value.
    $("[data-if]").forEach((block) => {
        const value = values[block.dataset.if];
        if (!value) return;
        block.hidden = false;
        const link = block.querySelector("a[data-href]");
        if (link) link.href = value;
        const text = block.querySelector("[data-text]");
        if (text) text.textContent = value;
    });

    const { pricing } = SITE;
    const rupees = (amount) => "₹" + amount.toLocaleString("en-IN");
    const cards = document.getElementById("plans-list");
    cards.innerHTML = pricing.plans.map((plan) => `
        <article class="card card--plan span-${12 / pricing.plans.length}">
            <h3>${plan.name} plan</h3>
            <p class="price"><span class="t-stat" data-price></span> <span class="muted" data-per></span></p>
            <p>${plan.limit}</p>
            <ul class="plan-list">${pricing.includes.map((item) => `<li>${item}</li>`).join("")}</ul>
        </article>`).join("");
    // the price ticks from the old period's number to the new one (at once under reduced motion or on first show)
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const tick = (el, to) => {
        const from = el.dataset.value === undefined ? to : Number(el.dataset.value);
        el.dataset.value = to;
        if (from === to || reduced.matches) { el.textContent = rupees(to); return; }
        const start = performance.now();
        const frame = (now) => {
            const k = Math.min(1, (now - start) / 450);
            el.textContent = rupees(Math.round(from + (to - from) * (1 - (1 - k) ** 3)));
            if (k < 1) requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
    };
    const show = (period) => {
        pricing.plans.forEach((plan, i) => {
            const card = cards.children[i];
            tick(card.querySelector("[data-price]"), plan[period]);
            card.querySelector("[data-per]").textContent = plan[period] === 0 ? "" : period === "monthly" ? "a month" : "a year";
        });
        $("[data-period]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.period === period)));
    };
    $("[data-period]").forEach((button) => button.addEventListener("click", () => show(button.dataset.period)));
    show("monthly");
    document.getElementById("price-draft").hidden = pricing.confirmed;
    document.getElementById("price-terms").hidden = !pricing.noSetupFeeCancelAnytime;
})();
