// Runs in <head> before the CSS and the app, so the first paint is already the right screen.
// It only checks whether this browser has a saved session note (assets/js/sessionHint.js:
// localStorage with "Keep me signed in", sessionStorage without) and marks <html>:
//   "booting"      until the app has decided what to show (main.js removes it);
//   "has-session"  when a note exists: the CSS shows the app shell, never Sign in.
//   "leaving"      when a visitor with no note is sent to the homepage (main.js then does nothing).
// No network, no library, no token read. CSP is script-src 'self', hence its own file.

/**
 * Where this visit to the app goes: "/home/" for a visitor on the bare "/" with nothing saved,
 * "" to open the app. Any query (?signin, ?signup, ?app, a confirm link's ?code=) or hash
 * (#members, #auth-check, #access_token=...) opens the app; so does the installed app.
 * Never sends /home/ anywhere, so /home/ -> / -> /home/ cannot loop.
 */
function gymffeineHomeRedirect(visit) {
    var bare = visit.path === "/" && !visit.search && !visit.hash;
    return bare && !visit.standalone && !visit.hasSession ? "/home/" : "";
}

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
    function isStandalone() {
        try {
            return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
        } catch (error) {
            return false;
        }
    }
    var hasSession = hasNote("localStorage") || hasNote("sessionStorage");
    var target = gymffeineHomeRedirect({
        path: location.pathname,
        search: location.search,
        hash: location.hash,
        standalone: isStandalone(),
        hasSession: hasSession
    });
    if (target) {
        // Nothing of the app is painted or started while the homepage loads.
        root.classList.add("leaving");
        root.style.display = "none";
        location.replace(target);
        return;
    }
    root.classList.add("booting");
    if (hasSession) root.classList.add("has-session");
}());
