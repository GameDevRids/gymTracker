// The homepage is at "/" for everyone, search engines included. An owner who opens "/" (an old
// bookmark, or an installed app from before the app moved to /app) goes straight on to the app.
// Same session note as the app's assets/js/boot.js. No network, no token read; CSP needs its own file.
(function () {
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
    // A sign-in link's answer after "#" (the server never sees it) also belongs to the app.
    var authHash = /(^|[#&])(access_token|error|error_description|type)=/.test(location.hash.slice(1));
    if (hasNote("localStorage") || hasNote("sessionStorage") || isStandalone() || authHash) {
        document.documentElement.style.display = "none";
        location.replace("/app" + location.search + location.hash);
    }
}());
