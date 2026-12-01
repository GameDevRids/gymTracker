// Small motion helpers. Everything animates transform and opacity only (see assets/css/polish.css),
// for 120-220 ms, and nothing moves when the phone asks for reduced motion.

export const reducedMotion = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;

/** A short fade-in on an element whose content was just replaced (a page change, or data replacing a skeleton). */
export function fadeIn(element) {
    if (!element || reducedMotion()) return;
    element.classList.remove("fade-in");
    void element.offsetWidth; // restarts the animation when it is already on
    element.classList.add("fade-in");
}

const LEAVE_MS = 200;

/** A row that is renewed or removed fades and shrinks out (CSS .is-leaving); resolves when it is gone. */
export function leaveRow(element) {
    if (!element || reducedMotion()) return Promise.resolve();
    element.classList.add("is-leaving");
    return new Promise((resolve) => setTimeout(resolve, LEAVE_MS));
}
