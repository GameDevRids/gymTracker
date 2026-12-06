// Before the first paint: the entrance animation starts, and is let go of if the kit never loads.
(() => {
    const root = document.documentElement;
    root.classList.add("m-enter", "mo-js");
    setTimeout(() => root.classList.add("m-enter-done"), 700);
    setTimeout(() => root.classList.add("mo-safe"), 2500);
})();
