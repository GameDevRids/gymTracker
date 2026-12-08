// Runs in <head> before the CSS and the app, so the first paint is already the right screen.
// It only checks whether this browser has a saved session note (assets/js/sessionHint.js:
// localStorage with "Keep me signed in", sessionStorage without) and marks <html>:
//   "booting"      until the app has decided what to show (main.js removes it);
//   "has-session"  when a note exists: the CSS shows the app shell, never Sign in.
// The app lives at /app; the homepage at / sends signed-in owners here (site/owner.js).
// No network, no library, no token read. CSP is script-src 'self', hence its own file.
(function () {
    var root = document.documentElement;
    function hasNote(storageName) {
        try {
            var note = JSON.parse(window[storageName].getItem("gympulse.session-hint") || "null");
            return Boolean(note && note.userId && note.gym && note.gym.id);
        } catch (error) {
            return false;
        }
    }
    root.classList.add("booting");
    if (hasNote("localStorage") || hasNote("sessionStorage")) root.classList.add("has-session");
}());
