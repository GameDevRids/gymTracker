// Starts the kit and the page's motion after the first frame is painted, so script never holds up the first
// paint on a slow phone (Lighthouse mobile LCP 2.6 s -> 2.3 s with the heartbeat's late start). The files are
// already fetched (modulepreload in the head); this only runs them, system.js first, as the script tags did.
requestAnimationFrame(() => setTimeout(async () => {
    try {
        await import('./system.js');
        await Promise.all([import('./motion/motion.js'), import('./layout/layout.js'), import('./home.js')]);
    } catch (error) {
        console.warn('start.js', error);
    }
}, 0));
