// Gymffeine homepage motion (website-motion): the renewal ticker, the header on scroll, magnetic buttons,
// and on a desktop pointer only Lenis and the pinned walkthrough (GSAP + ScrollTrigger, self-hosted in
// assets/vendor). Phones never download GSAP or Lenis. Each part fails on its own; with no script, or
// under reduced motion, the page stands as written.
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const desktop = matchMedia('(min-width: 1024px) and (hover: hover) and (pointer: fine)');

/* ---------------------------------------------------------------- the renewal ticker */
function ticker() {
    const art = document.querySelector('.app--today');
    const list = art?.querySelector('.pulse__list');
    const pause = art?.querySelector('.pulse__pause');
    if (!list || !pause) return;
    // the dot rests off screen and in a hidden tab, whatever the motion setting
    new IntersectionObserver(([entry]) => art.classList.toggle('is-off', !entry.isIntersecting)).observe(art);
    if (reduced.matches) return;

    const rows = list.children.length;
    const copy = list.firstElementChild.cloneNode(true);
    copy.setAttribute('aria-hidden', 'true');
    list.append(copy);   // the first row again, so the last step lands on it and jumps back unseen
    let at = 0, timer = 0, seen = true, paused = false;
    const step = () => {
        at += 1;
        list.style.transform = `translateY(${-at * list.firstElementChild.offsetHeight}px)`;
        if (at === rows) setTimeout(() => {
            list.classList.add('is-jump');
            at = 0;
            list.style.transform = '';
            void list.offsetHeight;
            list.classList.remove('is-jump');
        }, 650);
    };
    const run = () => { clearInterval(timer); if (seen && !paused && !document.hidden) timer = setInterval(step, 2600); };
    // the heartbeat and the ticker start as the hero's entrance ends, never with the first paint
    setTimeout(() => art.classList.add('is-live'), 1200);
    pause.hidden = false;
    pause.addEventListener('click', () => {
        paused = !paused;
        pause.setAttribute('aria-pressed', String(paused));
        pause.setAttribute('aria-label', paused ? 'Play the moving list' : 'Pause the moving list');
        art.classList.toggle('is-paused', paused);
        run();
    });
    new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; run(); }).observe(art);
    document.addEventListener('visibilitychange', run);
}

/* ---------------------------------------------------------------- the header on scroll */
function header() {
    const bar = document.querySelector('.nav');
    if (!bar) return;
    let last = scrollY;
    addEventListener('scroll', () => {
        const y = scrollY;
        if (Math.abs(y - last) < 6) return;
        bar.classList.toggle('is-tucked', y > last && y > bar.offsetHeight * 2);
        last = y;
    }, { passive: true });
}

/* ---------------------------------------------------------------- magnetic buttons */
function magnetic() {
    if (!desktop.matches || reduced.matches) return;
    document.querySelectorAll('.btn--primary').forEach((button) => {
        button.addEventListener('pointermove', (event) => {
            const box = button.getBoundingClientRect();
            const x = (event.clientX - box.left) / box.width - 0.5;
            const y = (event.clientY - box.top) / box.height - 0.5;
            button.style.translate = `${(x * 10).toFixed(1)}px ${(y * 8).toFixed(1)}px`;
        });
        button.addEventListener('pointerleave', () => { button.style.translate = ''; });
    });
}

/* ---------------------------------------------------------------- desktop: Lenis and the pinned walkthrough */
const load = (src) => new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL(src, import.meta.url).href; // relative to this file: the page is at /, its files at /home/
    script.onload = resolve;
    script.onerror = () => reject(new Error(`home.js: ${src} did not load`));
    document.head.append(script);
});

function walkthrough() {
    const section = document.querySelector('.walk');
    const steps = [...(section?.querySelectorAll('.walk__step') ?? [])];
    if (steps.length < 2) return;
    const texts = steps.map((step) => step.querySelector('.walk__text'));
    const screens = steps.map((step) => step.querySelector('.walk__screen'));
    const rail = document.createElement('div');
    rail.className = 'walk__rail';
    rail.setAttribute('aria-hidden', 'true');
    rail.append(document.createElement('i'));
    section.querySelector('.walk__steps').append(rail);
    section.classList.add('is-pinned');

    const { gsap } = window;
    const timeline = gsap.timeline({
        defaults: { ease: 'none' },
        scrollTrigger: { trigger: section, start: 'top top', end: `+=${(steps.length - 1) * 100}%`, pin: true, scrub: 0.6, anticipatePin: 1 }
    });
    for (let i = 1; i < steps.length; i += 1) {
        const at = i - 1;
        timeline
            .to(texts[i - 1], { opacity: 0, y: -24, duration: 0.35 }, at + 0.3)
            .to(screens[i - 1], { opacity: 0, y: -40, scale: 0.94, duration: 0.35 }, at + 0.3)
            .fromTo(texts[i], { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 0.35 }, at + 0.55)
            .fromTo(screens[i], { opacity: 0, y: 40, scale: 0.94 }, { opacity: 1, y: 0, scale: 1, duration: 0.35 }, at + 0.55);
    }
    timeline.fromTo(rail.firstChild, { scaleX: 1 / steps.length }, { scaleX: 1, duration: steps.length - 1 }, 0);
}

async function desktopOnly() {
    // shortcut: decided once at load; a window resized across 1024px keeps what it started with until reload
    if (!desktop.matches || reduced.matches) return;
    await Promise.all([load('vendor/lenis-1.3.30.min.js'), load('vendor/gsap-3.15.1.min.js')]);
    await load('vendor/ScrollTrigger-3.15.1.min.js');
    const { gsap, ScrollTrigger, Lenis } = window;
    gsap.registerPlugin(ScrollTrigger);
    // anchors stay native (no Lenis anchors): the jump, the address and the focus move as the browser does them
    const lenis = new Lenis({ autoRaf: false });
    lenis.on('scroll', ScrollTrigger.update);
    gsap.ticker.add((time) => lenis.raf(time * 1000));
    gsap.ticker.lagSmoothing(0);
    walkthrough();
    ScrollTrigger.refresh();
}

for (const [name, part] of Object.entries({ ticker, header, magnetic })) {
    try { part(); } catch (error) { console.warn(`home.js: ${name}`, error); }
}
// the heavy parts wait for the page to be in and idle, so they never compete with the first paint
const later = () => desktopOnly().catch((error) => console.warn(error.message ?? error));
const idle = () => ('requestIdleCallback' in window ? requestIdleCallback(later, { timeout: 2000 }) : setTimeout(later, 300));
if (document.readyState === 'complete') idle(); else addEventListener('load', idle, { once: true });
