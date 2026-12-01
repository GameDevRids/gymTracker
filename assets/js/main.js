import {
    state,
    getMember,
    memberBalance,
    addPaidAmount,
    startWorkspace,
    loadAllMembersFromApi,
    createMemberOnApi,
    updateMemberOnApi,
    updateMemberFieldsOnApi,
    reloadMemberFromApi,
    ensureMember,
    setWhatsAppConsentOnApi,
    loadConsentHistory,
    deleteMemberOnApi
} from "./state.js";
import { renderDashboard, drawDashboardCharts } from "./modules/dashboard.js";
import { MEMBERS_PAGE_SIZE, filterMembers, renderMemberResults, renderMembers, renderProfile } from "./modules/members.js";
import { renderPlansPage, loadPlans, setPlanSearch, setPlanStatus, handlePlanAction, handlePlanSubmit, updatePlanDurationField, updatePlanHoldDefault } from "./modules/plans.js";
import {
    handleMembershipAction,
    loadAllMemberships,
    loadMemberMembershipHistory,
    getCurrentMembership,
    planNameFor,
    renewalMemberships,
    setMemberCurrentMembership,
    submitMembershipAssignment,
    updateAssignmentForm
} from "./modules/memberMemberships.js";
import { fetchActivePlans } from "./api/plansApi.js";
import { handleImportAction, handleImportChange, handleImportFile, openMemberImport } from "./modules/memberImportUi.js";
import { createMemberPlanAssignment, fetchMemberMembershipHistory } from "./api/membershipsApi.js";
import { createPayment, fetchMemberPayments } from "./api/paymentsApi.js";
import { apiClient, clearApiCache, clearAuthSession, ensureFreshSession, lastSessionRejection, onSessionChange, restoreAuthSessionWithRetry, setAuthSession, setUnauthorizedHandler } from "./api/apiClient.js";
import { markReminderSent, reminderBlocker, reminderKey, renderExpiring } from "./modules/expiring.js";
import { renderOperationsPage, drawAnalyticsCharts, renderFollowups, retentionRows } from "./modules/operations.js";
import { DEFAULT_VIEW, renewalsBadgeCount, resolveTab, resolveView } from "./navigation.js";
import { renderRenewalsPage } from "./modules/renewalsPage.js";
import { dueEnquiries, enquiries, enquiryTab, handleEnquiryAction, linkEnquiryToMember, loadEnquiries, recordEnquiryMessage, renderEnquiriesPage, setEnquiryTab } from "./modules/enquiriesPage.js";
import { handleEnquiryTemplateAction, handleEnquiryTemplateEvent, handleEnquiryTemplateSubmit, loadEnquiryTemplates } from "./modules/enquiryTemplateUi.js";
import { settingsPage, showSettingsList, showSettingsSection } from "./modules/settingsPage.js";
import { openModal, closeModal, onModalClose } from "./components/modal.js";
import { toast } from "./components/toast.js";
import { fadeIn, leaveRow } from "./components/motion.js";
import { applyNavigationTranslations, getLanguage, isSupportedLanguage, setLanguage, t } from "./i18n.js";
import { loadWelcomeFacts, loadWelcomeLog, loadWelcomeTemplates, welcomeBlocker } from "./modules/welcome.js";
import { handleUpiPaymentAction, loadGymSettings, loadPaymentsPage, methodLabel, openReceiptDialog, paymentsPage, renderUpiTestQr, saveGymSettingsOnApi, updatePaymentQrPanel, whenGymSettingsApplied } from "./modules/upiPayments.js";
import { upiIdProblem, UTR_PATTERN } from "./upi.js";
import { openVoidDialog, voidSummary } from "./modules/paymentVoid.js";
import { amountProblem, balancesDue, chooseMembership, duplicateQuestion, newRequestKey, recentDuplicate, rejectionMessage, rupees } from "./paymentRules.js";
import { handleAttendanceAction, loadAttendanceFeed, loadMemberAttendance, loadMemberDevices, manualCheckIn, openCheckInByName, pauseCheckinForPhoto, refreshVisitsSection, renderCheckInPage, searchCheckInMembers, selectVisitsDay, startCheckInScreen, stopCheckInScreen, watchApprovals } from "./modules/attendance.js";
import { handleCheckinSettingsAction, loadCheckinSettings, saveAttendanceSettings } from "./modules/checkinSettingsUi.js";
import { editPhotoField, handlePhotoAction, hydratePhotos, loadProfilePhoto, mountEditPhoto, mountFormPhoto, photoFormField, saveFormPhoto } from "./modules/memberPhotos.js";
import { usesMemberQr } from "./modules/checkinMethod.js";
import { handleWelcomeAction, handleWelcomeTemplateEvent, handleWelcomeTemplateSubmit, prepareWelcomeCard } from "./modules/welcomeUi.js";
import { PHONE_ERROR, PHONE_HELP, addMemberFieldsHtml, addedActions, consentStepHtml, formPayment, toggleAddQr, updateAddPayment } from "./modules/addMember.js";
import { expiryReminderTemplate, handleReminderTemplateAction, handleReminderTemplateEvent, handleReminderTemplateSubmit, loadReminderTemplates, recordExpiryReminder } from "./modules/expiryReminder.js";
import { currentSummary, loadSummary } from "./modules/summary.js";
import { forgetEmptyLocalData, handleLocalDataAction, localDataToMove, openLocalDataDialog } from "./modules/localData.js";
import { MEMBER_NAME_MESSAGES, addDays, cleanMemberName, displayName, titleCaseName, downloadCSV, escapeHTML, formatDate, formatINR, formatPlanDuration, indiaISODate, isValidIndianPhone, localISODate, memberNameIssue, normalizeIndianPhone, setDateFormat, visitDay } from "./utils.js";
import { readUiPreferences, saveUiPreferences } from "./storage.js";
import { bindAuthPasswordLinks, checkAccountBeforeApp, downloadGymWorkbook, handleAuthPasswordSubmit, handleTermsSubmit, openDeleteGymDialog, reportProblemUrl, setAccountEmail, startPasswordResetIfLinked, submitChangePassword, submitDeleteGym } from "./modules/account.js";
import { APP_VERSION } from "./version.js";
import { reportSignInShown, startErrorReporting } from "./errorReporting.js";
import { clearSessionHint, readSessionHint, saveLastSignIn, saveSessionHint, saveSessionToken, savedSession } from "./sessionHint.js";
import { watchAuthCheck } from "./modules/authCheck.js";
import { handleRenewSubmit, openRenewSheet } from "./modules/renewSheet.js";
import { handleHoldAction, handleHoldSubmit, loadMemberHolds } from "./modules/holds.js";
import { STATUS_LABELS } from "./memberStatus.js";
import { watchDialogAutofill } from "./components/autofill.js";
import { gymArea, watchPageTitle } from "./layout.js";
import { confirmWarnings, memberWarnings } from "./memberChecks.js";
import { loadRenewalSettings, saveRenewalSettings, syncHoldFeeField } from "./modules/renewalSettingsUi.js";
import { loadWhatsAppAuto, saveWhatsAppAuto } from "./modules/whatsappAutoUi.js";
import { dropFromLapsed, handleLapsedClick, lapsedCount, loadLapsed, reloadLapsed, renderLapsedBody, setLapsedList } from "./modules/lapsed.js";
import { hideSetupChecklist, loadSetupPlans } from "./modules/setupChecklist.js";

const page = document.querySelector("#page-content");
// The pages: Today, Members, Check-in, Payments, Renewals, Plans, Reports, Settings (and a member's
// profile). Older page ids still work as links and saved pages: see navigation.js.
const viewTitles = {
    overview: "Today", members: "Members", enquiries: "Enquiries", scan: "Check-in", payments: "Payments", renewals: "Renewals",
    plans: "Membership plans", reports: "Reports", settings: "Settings", profile: "Member profile"
};
// Conveniences remembered in this browser (storage.js): the last page, member filters and the
// Expiring soon window. Everything else comes from the database.
const uiPreferences = readUiPreferences();
const MEMBER_FILTERS = ["all", "active", "expiring", "in_grace", "lapsed", "old", "upcoming", "on_hold", "none", "blocked"];
const MEMBER_SORTS = ["name", "expiry", "joined"];
// One landing page: the one in the address (#renewals, an old bookmark's new home), else Today.
// The last page used is not reopened, so startup never moves from one page to another.
const startPage = resolveView(window.location.hash);
let currentView = startPage && startPage.view !== "profile" ? startPage.view : DEFAULT_VIEW;
let renewalsTab = resolveTab(startPage?.tab || uiPreferences.renewalsTab);
setEnquiryTab(uiPreferences.enquiryTab);
let profileId = "";
let memberFilters = {
    search: "",
    filter: MEMBER_FILTERS.includes(uiPreferences.memberFilter) ? uiPreferences.memberFilter : "all",
    sort: MEMBER_SORTS.includes(uiPreferences.memberSort) ? uiPreferences.memberSort : "name",
    page: 1
};
let memberRequestVersion = 0;
let memberPlanRequest = 0;
let memberSaving = false;
let expiringMemberships = [];
let expiringStatus = "loading";
// "loading" until every member has loaded after sign-in, so the list shows skeletons, not "No members yet".
let membersStatus = "loading";
let expiringRequestVersion = 0;
let activeSession;
// The user whose workspace was started from the saved session note while the session restores.
let shellUserId = "";
let localDataOffered = false;
let profileLoading = "";

/** The app has chosen what to show: the first-paint classes from boot.js stop applying. */
function endBoot({ signedIn = true } = {}) {
    document.documentElement.classList.remove("booting");
    if (!signedIn) document.documentElement.classList.remove("has-session");
}

function showAuthScreen(onboarding = false, message = "") {
    endBoot({ signedIn: false });
    document.querySelector("#auth-screen").hidden = false;
    document.querySelector("#app-shell").hidden = true;
    document.querySelector(".mobile-bottom-nav").hidden = true;
    document.querySelector("#login-form").hidden = onboarding;
    document.querySelector("#forgot-password-form").hidden = true;
    document.querySelector("#reset-password-form").hidden = true;
    document.querySelector("#terms-form").hidden = true;
    document.querySelector("#deletion-pending").hidden = true;
    document.querySelector("#connecting-panel").hidden = true;
    document.querySelector("#auth-description").hidden = false;
    document.querySelector("#create-gym-form").hidden = !onboarding;
    document.querySelector("#auth-title").textContent = onboarding ? "Create your gym" : "Sign in to Gymffeine";
    document.querySelector("#auth-description").textContent = onboarding
        ? "Your account is ready. Set up a gym workspace to continue."
        : "Use your owner account to manage your gym.";
    const error = document.querySelector(onboarding ? "#gym-error" : "#auth-error");
    error.textContent = message;
    error.hidden = !message;
}

function saveAuthNotice(message) {
    try {
        sessionStorage.setItem("gympulse.auth.notice", message);
    } catch (error) {
        console.error("Gymffeine could not save the sign-in notice.", error);
    }
}

function takeAuthNotice() {
    try {
        const message = sessionStorage.getItem("gympulse.auth.notice") || "";
        sessionStorage.removeItem("gympulse.auth.notice");
        return message;
    } catch (error) {
        console.error("Gymffeine could not read the sign-in notice.", error);
        return "";
    }
}

// The gym's language and date format, saved in the database; applied at sign-in and on change.
function applyGymPreferences({ language, date_format: dateFormat } = {}) {
    if (isSupportedLanguage(language)) {
        setLanguage(language);
        state.gym.language = language;
    }
    if (dateFormat) state.gym.dateFormat = dateFormat;
    setDateFormat(state.gym.dateFormat);
}

function startAuthenticatedApp(session) {
    activeSession = session;
    setAccountEmail(session.user?.email);
    document.querySelector("#auth-screen").hidden = true;
    document.querySelector("#app-shell").hidden = false;
    document.querySelector(".mobile-bottom-nav").hidden = false;
    endBoot();
    document.querySelector("#gym-name-label").textContent = session.gym.name;
    document.querySelector(".gym-avatar").textContent = session.gym.name.trim().slice(0, 1).toUpperCase() || "G";
    const ownerName = session.user.email || "Gym owner";
    document.querySelector(".sidebar-profile strong").textContent = ownerName;
    document.querySelector(".profile-avatar").textContent = ownerName.slice(0, 1).toUpperCase();
    state.gym.name = session.gym.name;
    state.gym.id = session.gym.id;
    state.gym.isDemo = session.gym.is_demo === true;
    // The owner can import members; other roles cannot (the server checks too).
    state.gym.role = session.gym.role || "owner";
    applyGymPreferences(session.gym);
    render();
    refreshMembersFromApi();
    loadExpiringMemberships();
    loadSummary(rerenderSummaryViews);
    loadSetupPlans(() => { if (currentView === "overview") render(); });
    if (currentView === "enquiries") { loadEnquiries(rerenderEnquiries); loadEnquiryTemplates().then(() => { if (currentView === "enquiries") render(); }); }
    if (currentView === "renewals") setLapsedList(renewalsTab);
    if (currentView === "renewals" && (renewalsTab === "lapsed" || renewalsTab === "old")) loadLapsed(renewalsTab, rerenderLapsed);
    // Loaded early so the "Member added" dialog and Expiring soon can open WhatsApp without waiting.
    loadWelcomeTemplates();
    loadReminderTemplates().then(() => { if (["renewals", "settings"].includes(currentView)) render(); });
    loadAttendanceFeed(rerenderAttendanceViews);
    // The gym's one check-in method decides what the Check-in screen, profile and cards show.
    loadCheckinSettings().then(() => {
        rerenderForCheckinMethod();
        watchApprovals(() => { if (["scan", "profile"].includes(currentView)) render(); }, () => ["scan", "overview"].includes(currentView));
    });
    // Gym phone, address, UPI details and preferences live in the database.
    whenGymSettingsApplied((settings) => applyGymPreferences(settings));
    loadGymSettings().then(() => {
        if (currentView === "settings") render();
        offerLocalDataMove();
    });
    loadAllMemberships(() => {
        if (["overview", "members", "renewals"].includes(currentView)) render();
    });
    loadPaymentsPage(() => { if (["payments", "overview"].includes(currentView)) render(); });
    if (currentView === "settings") loadWhatsAppAuto().then(() => { if (currentView === "settings") render(); });
}

// Once per page load: an older version's data still in this browser is offered for the move.
function offerLocalDataMove() {
    forgetEmptyLocalData();
    if (localDataOffered || !localDataToMove()?.any) return;
    localDataOffered = true;
    if (!document.querySelector("#modal-root .modal")) openLocalDataDialog();
}

// After "Move my saved data to the cloud": reload what the move changed.
function afterLocalDataMove() {
    loadGymSettings().then(() => render());
    loadReminderTemplates({ force: true }).then(() => render());
    loadExpiringMemberships();
    loadAttendanceFeed(rerenderAttendanceViews);
    render();
}

// The page being opened starts its data while the account check runs; the shared request cache
// (apiClient.get) hands the same answer to the loader that asks for it a moment later.
function prefetchCurrentPage() {
    const wanted = { overview: ["/api/summary", { months: 6 }], members: ["/api/members", { page: 1, limit: 100 }], renewals: ["/api/memberships/expiring", {}] }[currentView];
    if (wanted) apiClient.get(wanted[0], { params: wanted[1] }).catch(() => {});
}

function acceptSession(session) {
    // Already started from the saved note on app open: keep what is on screen.
    if (shellUserId !== session.user.id) startWorkspace(session.user.id);
    shellUserId = "";
    setAuthSession(session);
    saveSessionHint(session);
    activeSession = session;
    prefetchCurrentPage();
    // Terms first (once per version), then the app, or the "scheduled for deletion" screen.
    checkAccountBeforeApp(session, () => {
        if (!session.gym) showAuthScreen(true);
        else startAuthenticatedApp(session);
    });
}

function rerenderLapsed() {
    if (currentView === "renewals") render();
}

// Pages that show gym-wide totals redraw when they arrive.
function rerenderSummaryViews() {
    if (["overview", "reports", "payments"].includes(currentView)) render();
}

// After a renewal is saved: the member leaves Expiring soon at once when the new plan covers them
// (the server's list follows), and the plans, totals, balance and payments are reloaded.
function afterRenewal(result) {
    const memberId = result.membership.member_id;
    const leaves = result.membership.end_date >= indiaISODate();
    const card = leaves ? document.querySelector(`.expiring-card:has(button[data-id="${CSS.escape(memberId)}"])`) : null;
    leaveRow(card).then(() => {
        if (leaves) {
            expiringMemberships = expiringMemberships.filter((item) => item.member?.id !== memberId);
            dropFromLapsed(memberId);
        }
        reloadLapsed(rerenderLapsed);
        refreshTotals(memberId);
        loadAllMemberships(() => render());
        loadExpiringMemberships();
        loadPaymentsPage(() => { if (["payments", "overview"].includes(currentView)) render(); });
        render();
    });
}

// After a hold is started, resumed or cancelled: the plan's dates, the member's status and the lists
// behind the sheet (Expiring soon, Lapsed, totals, payments) are reloaded.
function afterHoldChange(result) {
    const memberId = result.hold.member_id;
    if (result.hold.ended_on === null && !result.hold.cancelled) {
        expiringMemberships = expiringMemberships.filter((item) => item.member?.id !== memberId);
    }
    reloadLapsed(rerenderLapsed);
    refreshTotals(memberId);
    loadAllMemberships(() => render());
    loadExpiringMemberships();
    loadPaymentsPage(() => { if (["payments", "overview"].includes(currentView)) render(); });
    render();
}

// Totals, the member's balance and the payments list change after payments, plans and archives.
function refreshTotals(memberId = "") {
    loadSummary(rerenderSummaryViews);
    if (memberId) reloadMemberFromApi(memberId).then(() => { if (["profile", "members", "renewals"].includes(currentView)) render(); }).catch(() => {});
}

function mapPayment(payment) {
    return {
        id: payment.id,
        memberId: payment.member_id,
        membershipId: payment.membership_id,
        amount: Number(payment.amount),
        date: payment.paid_on,
        method: payment.method.charAt(0).toUpperCase() + payment.method.slice(1),
        // A hold fee given back when its hold was cancelled shows as refunded; a voided one as voided.
        kind: payment.kind || "plan",
        status: payment.status === "voided" ? "voided" : payment.refunded_at ? "refunded" : "paid",
        voidedAt: payment.voided_at || null,
        voidedByName: payment.voided_by_name || null,
        voidReason: payment.void_reason || "",
        notes: payment.note || "",
        receiptNumber: payment.receipt_number || "",
        upiReference: payment.upi_reference || ""
    };
}

// "Reminded" marks come from the database: each expiring row has reminded_at for its end date.
function remindedKeys() {
    return new Set(expiringMemberships.filter((membership) => membership.reminded_at).map((membership) => reminderKey(membership)));
}

function render() {
    setDateFormat(state.gym.dateFormat || "DD MMM YYYY");
    applyNavigationTranslations();
    document.querySelectorAll(".nav-link[data-view]").forEach((link) => link.classList.toggle("active", link.dataset.view === currentView));
    const mobilePrimaryViews = ["overview", "members", "scan", "renewals"];
    document.querySelectorAll(".mobile-nav-link[data-view]").forEach((link) => {
        const active = link.dataset.view === currentView;
        link.classList.toggle("active", active);
        link.setAttribute("aria-current", active ? "page" : "false");
    });
    document.querySelector('[data-action="mobile-more"]')?.classList.toggle("active", !mobilePrimaryViews.includes(currentView));
    const titleKeys = { overview: "today", scan: "checkin", members: "members", enquiries: "enquiries", plans: "plans", payments: "payments", renewals: "renewals", reports: "reports", settings: "settings" };
    document.querySelector("#current-page").textContent = titleKeys[currentView] ? t(titleKeys[currentView]) : viewTitles[currentView] || "Today";
    updateRenewalsBadge();
    updateEnquiriesBadge();
    document.querySelector("#gym-name-label").textContent = state.gym.name;
    document.querySelector(".gym-avatar").textContent = state.gym.name.trim().slice(0, 1).toUpperCase() || "G";
    showGymArea();
    const now = new Date();
    document.querySelector("#today-label").textContent = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(now);
    const hadSkeleton = Boolean(page.querySelector(".skeleton-list"));
    try {
        renderPage(page);
        if (hadSkeleton && !page.querySelector(".skeleton-list")) fadeIn(page);
    } catch (error) {
        // A screen that cannot be drawn says so (with Retry) instead of leaving the last skeleton up.
        console.error(error);
        page.innerHTML = `<div class="empty-state" role="alert"><p>This page could not be shown. ${escapeHTML(error?.message || "")}</p><button class="button button-secondary" type="button" data-action="retry-render">Try again</button></div>`;
    }
    // Member photos load after the page is drawn, from short-lived signed URLs.
    hydratePhotos(page);
    watchPageTitle(page, document.querySelector(".topbar"));
}

// Under the gym's name in the menu: its city or area from the address, or nothing.
function showGymArea() {
    const label = document.querySelector("#gym-area-label");
    if (!label) return;
    label.textContent = gymArea(state.gym.address);
    label.hidden = !label.textContent;
}

// The Renewals badge: members still to remind plus members in grace (the number that needs action).
function updateRenewalsBadge() {
    const count = expiringStatus === "ready" ? renewalsBadgeCount(expiringMemberships, reminderBlocker) : 0;
    for (const badge of document.querySelectorAll("#renewals-count, #renewals-count-mobile")) {
        badge.textContent = count > 99 ? "99+" : String(count);
        badge.hidden = count === 0;
    }
}

// The Enquiries badge: open enquiries whose follow-up is due today or overdue.
function updateEnquiriesBadge() {
    const count = dueEnquiries() ?? currentSummary().data?.enquiries_due ?? 0;
    const badge = document.querySelector("#enquiries-count");
    if (!badge) return;
    badge.textContent = count > 99 ? "99+" : String(count);
    badge.hidden = !count;
}

// After an enquiry changes: the page, Today's Needs attention and the badge.
function rerenderEnquiries() {
    if (enquiries.status === "idle") loadEnquiries(rerenderEnquiries);
    if (["enquiries", "overview"].includes(currentView)) render();
    else updateEnquiriesBadge();
}

// The tab's own list, drawn inside the Renewals page.
function renewalsBody() {
    if (renewalsTab === "expiring") return renderExpiring(expiringMemberships, expiringStatus, expiryReminderTemplate(), remindedKeys());
    if (renewalsTab === "followups") return renderFollowups();
    return renderLapsedBody(renewalsTab);
}

function renewalsCounts() {
    return {
        expiring: expiringStatus === "ready" ? expiringMemberships.length : null,
        lapsed: lapsedCount("lapsed"),
        old: lapsedCount("old"),
        followups: membersStatus === "ready" ? retentionRows().length : null
    };
}

function renderPage(page) {
    if (currentView === "enquiries") {
        page.innerHTML = renderEnquiriesPage();
    } else if (currentView === "renewals") {
        page.innerHTML = renderRenewalsPage({ tab: renewalsTab, counts: renewalsCounts(), body: renewalsBody() });
    } else if (currentView === "overview") {
        page.innerHTML = renderDashboard();
        drawDashboardCharts();
    } else if (currentView === "members") {
        page.innerHTML = renderMembers({ ...memberFilters, loading: membersStatus === "loading", failed: membersStatus === "error" });
    } else if (currentView === "plans") {
        page.innerHTML = renderPlansPage();
    } else if (currentView === "profile") {
        page.innerHTML = profileLoading === profileId && !getMember(profileId)
            ? `<div class="empty-state" role="status">Loading member…</div>`
            : renderProfile(profileId);
    } else if (currentView === "scan") {
        // The camera keeps running across re-renders, so the member-QR page is drawn once;
        // the poster front desk is redrawn whenever approvals or today's check-ins change.
        const cameraPage = usesMemberQr();
        if (!cameraPage || !page.querySelector("#scanner-root")) page.innerHTML = renderCheckInPage();
        else refreshVisitsSection();
        startCheckInScreen(rerenderCheckIn);
    } else {
        page.innerHTML = renderOperationsPage(currentView);
        if (currentView === "reports") drawAnalyticsCharts();
    }
}

// After a photo is added, changed, removed, approved or rejected.
function rerenderAfterPhoto(memberId) {
    if (currentView === "profile" && profileId === memberId) {
        loadProfilePhoto(memberId, () => { if (currentView === "profile" && profileId === memberId) render(); });
        loadProfileConsent(memberId);
    } else if (currentView === "scan") {
        rerenderCheckIn();
    } else {
        render();
    }
}

// Loads every member of the gym, so every page covers the whole gym.
async function refreshMembersFromApi({ silent = false } = {}) {
    const requestVersion = ++memberRequestVersion;
    try {
        await loadAllMembersFromApi();
        if (requestVersion !== memberRequestVersion) return;
        membersStatus = "ready";
        if (!silent) render();
    } catch (error) {
        if (requestVersion === memberRequestVersion) {
            if (membersStatus === "loading") {
                membersStatus = "error";
                if (currentView === "members") render();
            }
            if (!silent) toast(error.message || "Unable to load members from the backend.", "error");
        }
    }
}

function updateMemberCount() {
    // The sidebar only counts what needs action (Renewals), not how many members there are.
    updateRenewalsBadge();
}

// Typing in the search box redraws only the results, so the box keeps its focus.
function renderMembersResults() {
    const results = document.querySelector("#members-results");
    if (currentView !== "members" || !results || membersStatus === "loading") return render();
    results.innerHTML = renderMemberResults(memberFilters);
    hydratePhotos(results);
}

// Pages that read check-ins redraw when the database feed arrives.
function rerenderAttendanceViews() {
    if (["overview", "renewals", "reports", "profile"].includes(currentView)) render();
    else if (currentView === "scan") rerenderCheckIn();
}

function rerenderCheckIn() {
    if (currentView === "scan") render();
}

// After the check-in method loads or changes: a running camera stops if the gym no longer
// uses member QR cards, and every page drops what belongs to the other method.
function rerenderForCheckinMethod() {
    if (currentView === "scan") {
        stopCheckInScreen();
        page.innerHTML = "";
    }
    render();
    if (currentView === "profile" && profileId) loadMemberDevices(profileId, () => { if (currentView === "profile") render(); });
}

/** Opens a page. An old page id (expiring, retention, attendance, analytics, …) opens its new home. */
function navigate(id, tab) {
    const target = resolveView(id);
    if (!target || !viewTitles[target.view]) return;
    const view = target.view;
    if (view === "renewals") {
        renewalsTab = resolveTab(target.tab || tab || renewalsTab);
        setLapsedList(renewalsTab);
        saveUiPreferences({ renewalsTab });
    }
    // A link to Members with a status (Today › Holds ending this week) opens the list filtered to it.
    if (view === "members" && MEMBER_FILTERS.includes(tab)) {
        memberFilters = { ...memberFilters, filter: tab, page: 1 };
        saveUiPreferences({ memberFilter: tab });
    }
    if (view === "enquiries") {
        setEnquiryTab(target.tab || tab || enquiryTab());
        saveUiPreferences({ enquiryTab: enquiryTab() });
    }
    if (view === "settings") {
        // A link to a section opens it (a phone then shows just that section); the sidebar link shows the list.
        const section = target.section || tab;
        if (section) showSettingsSection(section, true);
        else showSettingsList();
    }
    if (currentView === "scan" && view !== "scan") stopCheckInScreen();
    if (currentView !== view) fadeIn(page);
    currentView = view;
    if (view !== "profile") profileId = "";
    syncHash(view);
    if (view === "overview") loadSetupPlans(() => { if (currentView === "overview") render(); });
    render();
    if (view === "enquiries") {
        loadEnquiries(rerenderEnquiries);
        loadEnquiryTemplates().then(() => { if (currentView === "enquiries") render(); });
    }
    if (view === "renewals") {
        loadExpiringMemberships();
        if (renewalsTab === "lapsed" || renewalsTab === "old") loadLapsed(renewalsTab, rerenderLapsed);
    }
    if (view === "plans") loadPlans(renderPlansIfCurrent);
    if (["overview", "reports", "payments"].includes(view)) loadSummary(rerenderSummaryViews);
    if (view === "settings") {
        const renderSettings = () => { if (currentView === "settings") render(); };
        loadWelcomeTemplates({ force: true }).then(renderSettings);
        loadReminderTemplates({ force: true }).then(renderSettings);
        loadEnquiryTemplates({ force: true }).then(renderSettings);
        loadGymSettings().then(renderSettings);
        loadCheckinSettings().then(renderSettings);
        loadRenewalSettings().then(renderSettings);
        loadWhatsAppAuto().then(renderSettings);
    }
    if (view === "scan") loadAttendanceFeed(rerenderAttendanceViews);
    if (view === "payments") loadPaymentsPage(() => { if (currentView === view) render(); });
    if (view === "profile" && profileId && !getMember(profileId)) {
        // A member who is not loaded yet (for example just added on another phone).
        const wanted = profileId;
        profileLoading = wanted;
        render();
        ensureMember(wanted)
            .catch((error) => toast(error.message || "This member could not be loaded.", "error"))
            .finally(() => {
                if (profileLoading === wanted) profileLoading = "";
                if (currentView === "profile" && profileId === wanted) navigate("profile");
            });
    } else if (view === "profile" && profileId) {
        loadMemberMembershipHistory(profileId);
        loadMemberHolds(profileId, () => { if (currentView === "profile") render(); });
        loadMemberPaymentsFromApi(profileId);
        loadProfileConsent(profileId);
        loadProfileWelcome(profileId);
        const photoFor = profileId;
        loadProfilePhoto(photoFor, () => { if (currentView === "profile" && profileId === photoFor) render(); });
        const visitsFor = profileId;
        loadMemberDevices(visitsFor, () => { if (currentView === "profile" && profileId === visitsFor) render(); });
        loadMemberAttendance(visitsFor, () => { if (currentView === "profile" && profileId === visitsFor) render(); });
    }
    page.focus({ preventScroll: true });
    closeMobileMenu();
    window.scrollTo({ top: 0, behavior: "smooth" });
}

async function loadExpiringMemberships() {
    const requestVersion = ++expiringRequestVersion;
    // The skeleton is only for the first load; a reload keeps the list on screen.
    if (expiringStatus !== "ready") {
        expiringStatus = "loading";
        if (currentView === "renewals") render();
    }
    try {
        const response = await apiClient.get("/api/memberships/expiring");
        if (requestVersion !== expiringRequestVersion) return;
        expiringMemberships = Array.isArray(response.data) ? response.data : [];
        expiringStatus = "ready";
    } catch (error) {
        if (requestVersion !== expiringRequestVersion) return;
        if (expiringStatus === "ready") return;
        expiringMemberships = [];
        // renderExpiring shows an object status as an error message with "Try again".
        expiringStatus = { message: error.message || "Unable to load expiring memberships." };
    }
    if (currentView === "renewals") render();
    else updateRenewalsBadge();
}

/**
 * "Send reminder": WhatsApp opens through the link itself; this marks the card and logs the
 * reminder for the membership's current end date, so every device shows it as reminded.
 */
async function recordReminderClick(link) {
    const key = markReminderSent(link);
    if (!key) return;
    const membership = expiringMemberships.find((row) => reminderKey(row) === key);
    if (membership) membership.reminded_at = new Date().toISOString();
    updateRenewalsBadge();
    try {
        const message = new URL(link.href).searchParams.get("text") || "";
        await recordExpiryReminder({ memberId: link.dataset.memberId, membershipId: link.dataset.membershipId, body: message });
        toast(`Reminder sent: ${getMember(link.dataset.memberId)?.name || "member"}.`);
    } catch (error) {
        toast(`WhatsApp was opened, but the reminder was not saved: ${error.message || "please try again"}`, "error");
    }
}

async function loadMemberPaymentsFromApi(memberId, { silent = false } = {}) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(memberId)) return;
    try {
        const payments = await fetchMemberPayments(memberId);
        state.apiMemberPayments[memberId] = payments.map(mapPayment);
        if (currentView === "profile" && profileId === memberId) render();
    } catch (error) {
        if (silent) console.error(`Gymffeine could not load payments for member ${memberId}.`, error);
        else toast(error.message || "Could not load member payment history.", "error");
    }
}

function loadProfileConsent(memberId) {
    loadConsentHistory(memberId, () => {
        if (currentView === "profile" && profileId === memberId) render();
    });
}

function loadProfileWelcome(memberId) {
    if (welcomeBlocker(getMember(memberId))) return;
    const rerenderProfile = () => {
        if (currentView === "profile" && profileId === memberId) render();
    };
    loadWelcomeLog(memberId, rerenderProfile);
    loadWelcomeFacts(memberId).then(rerenderProfile);
}

function rerenderAfterWelcome() {
    if (currentView === "profile" || currentView === "settings") render();
}

function renderPlansIfCurrent() {
    if (currentView === "plans") render();
}

// The "⋯" menu in a member's row.
function closeRowMenus() {
    for (const menu of document.querySelectorAll(".row-menu:not([hidden])")) {
        menu.hidden = true;
        menu.style.cssText = "";
        menu.closest(".row-menu-wrap")?.querySelector(".row-menu-button")?.setAttribute("aria-expanded", "false");
    }
}

function toggleRowMenu(button) {
    const menu = button.closest(".row-menu-wrap")?.querySelector(".row-menu");
    if (!menu) return;
    const wasOpen = !menu.hidden;
    closeRowMenus();
    if (wasOpen) return;
    menu.hidden = false;
    button.setAttribute("aria-expanded", "true");
    // Fixed beside the button, flipped upward near the bottom of the screen, never off the left edge.
    const anchor = button.getBoundingClientRect();
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    const below = window.innerHeight - anchor.bottom;
    const top = below >= height + 12 || anchor.top < height + 12 ? anchor.bottom + 4 : anchor.top - height - 4;
    menu.style.position = "fixed";
    menu.style.top = `${Math.max(8, top)}px`;
    menu.style.left = `${Math.max(8, Math.min(anchor.right - width, window.innerWidth - width - 8))}px`;
    // No scrolling here: a scroll closes the menu, and focusing an item must not cause one.
    menu.querySelector("button")?.focus({ preventScroll: true });
}

window.addEventListener("scroll", () => closeRowMenus(), { passive: true, capture: true });
window.addEventListener("resize", () => closeRowMenus());

// The account menu at the bottom of the sidebar (Log out).
function toggleAccountMenu() {
    const menu = document.querySelector("#account-menu");
    const button = document.querySelector("#account-button");
    if (!menu || !button) return;
    const open = menu.hidden;
    menu.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    if (open) menu.querySelector("button")?.focus();
}

function closeAccountMenu() {
    const menu = document.querySelector("#account-menu");
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    document.querySelector("#account-button")?.setAttribute("aria-expanded", "false");
}

// Keeps the address bar on the current page (#renewals), so a bookmark or a reload comes back here.
// Only inside the app: the sign-in screens use the address for password-reset links.
function syncHash(view) {
    if (view === "profile" || document.querySelector("#app-shell")?.hidden) return;
    try {
        history.replaceState(null, "", `#${view}`);
    } catch {
        // A convenience; the app works the same without it.
    }
}

globalThis.addEventListener("gympulse:open-member", (event) => {
    if (!event.detail?.id) return;
    profileId = event.detail.id;
    navigate("profile");
});

window.addEventListener("hashchange", () => {
    const target = resolveView(window.location.hash);
    if (!target || target.view === "profile" || document.querySelector("#app-shell")?.hidden) return;
    const alreadyThere = target.view === currentView
        && (!target.tab || target.tab === renewalsTab)
        && (!target.section || target.section === settingsPage.section);
    if (alreadyThere) syncHash(target.view); // an old link to the page already open: the address still moves to the new name
    else navigate(window.location.hash);
});

function closeMobileMenu() {
    document.querySelector("#sidebar").classList.remove("open");
    document.querySelector("#mobile-scrim").classList.remove("visible");
    document.querySelector("#mobile-menu").setAttribute("aria-expanded", "false");
}

// Redraws after a change that is already saved in the database, with an optional message.
function safePersist(message = "Changes saved.") {
    render();
    if (message) toast(message);
}

function setField(name, label, value = "", type = "text", required = false, extra = "") {
    return `<div class="field"><label for="form-${name}">${label}${required ? " *" : ""}</label><input id="form-${name}" name="${name}" type="${type}" value="${escapeHTML(value)}" autocomplete="off" ${required ? "required" : ""} ${extra}></div>`;
}

function memberPlanOptions(plans, selected = "") {
    return plans.map((plan) => `<option value="${escapeHTML(plan.id)}" data-name="${escapeHTML(plan.name)}" data-price="${Number(plan.price)}" data-days="${Number(plan.duration_days)}" ${plan.id === selected ? "selected" : ""}>${escapeHTML(plan.name)} — ${escapeHTML(formatPlanDuration(plan.duration_days))} — ${formatINR(plan.price)}</option>`).join("");
}

function renderMemberPlanField(status, plans = []) {
    if (status === "loading") {
        return `<div class="field full"><span class="field-label">Membership plan *</span>${fieldSkeleton("Loading membership plans…")}</div>`;
    }
    if (status === "error") {
        return `<div class="field full"><label>Membership plan *</label><p class="helper-text" role="alert">Unable to load membership plans. Please try again.</p><button class="button button-secondary" type="button" data-action="retry-member-plans">Try again</button></div>`;
    }
    if (status === "empty") {
        return `<div class="field full"><label>Membership plan *</label><p class="helper-text" role="status">No active membership plans available. Create a plan first.</p></div>`;
    }
    return `<div class="field full"><label for="form-planId">Membership plan *</label><select id="form-planId" name="planId" required><option value="">Select a plan</option>${memberPlanOptions(plans)}</select></div>`;
}

function renderMemberFormBody(member, planStatus = "loading", plans = []) {
    const isEdit = Boolean(member);
    const open = `<form id="member-form" autocomplete="off" data-mode="${isEdit ? "update" : "create"}" data-id="${escapeHTML(member?.id || "")}" data-plans-state="${isEdit ? "not-needed" : planStatus}" class="form-grid" novalidate>`;
    // Add member: the desk order, with the rest under "More details" (modules/addMember.js).
    if (!isEdit) {
        return `${open}${addMemberFieldsHtml({
            nameField: nameField("form", ""),
            planField: renderMemberPlanField(planStatus, plans),
            photoField: photoFormField("form"),
            expiryPlaceholder: EXPIRY_PLACEHOLDER
        })}</form>`;
    }
    return `${open}
            ${editPhotoField(member)}
            ${nameField("form", member.nameMissing ? "" : member.name || "")}
            <div class="field"><label for="form-phone">Phone number *</label><input id="form-phone" name="phone" type="tel" value="${escapeHTML(member.phone || "")}" autocomplete="off" inputmode="tel" maxlength="13" pattern="(?:\\+91)?[6-9][0-9]{9}" placeholder="9876543210 or +919876543210" required aria-describedby="form-phone-help form-phone-error"><span id="form-phone-help" class="helper-text">${PHONE_HELP}</span><span id="form-phone-error" class="helper-text phone-error" role="alert" hidden>${PHONE_ERROR}</span></div>
            ${setField("email", "Email address", member.email || "", "email")}
            ${setField("dob", "Date of birth", member.dob || "", "date", false, `max="${localISODate()}"`)}
            <div class="field"><label for="form-gender">Gender</label><select id="form-gender" name="gender"><option value="">Not specified</option>${["Female", "Male", "Prefer not to say"].map((item) => `<option ${member.gender === item ? "selected" : ""}>${item}</option>`).join("")}</select></div>
            <div id="member-plan-field"><div class="field full"><label>Membership plan</label><p class="helper-text">Manage membership plans and dates using Assign plan.</p></div></div>
            ${setField("startDate", "Membership start date", member.startDate || "", "date", false, 'readonly aria-readonly="true"')}${setField("expiryDate", "Membership expiry date", member.expiryDate || "", "date", false, 'readonly aria-readonly="true"')}
            <div class="field"><span class="field-label">Total billed fees</span><p class="readonly-value">${formatINR(member.totalFees || 0)}</p><span class="helper-text">Fees are saved with each plan assignment and cannot be edited here.</span></div>
            ${setField("emergencyContact", "Emergency contact", member.emergencyContact || "", "tel")}
            <p class="helper-text field full" id="member-assignment-error" role="alert" hidden></p>
            <div class="field full"><label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="whatsappOptIn" ${member.whatsappOptIn === true ? "checked" : ""}> Member agrees to receive WhatsApp updates</label><span class="helper-text">${member.whatsappOptIn && member.whatsappOptInAt ? `Consent recorded on ${escapeHTML(formatDate(member.whatsappOptInAt.slice(0, 10)))}. ` : ""}Only change this when the member asks. Every change is kept in their consent history, and reminders skip members without consent.</span></div>
            <div class="field full"><label for="form-notes">Notes</label><textarea id="form-notes" name="notes" autocomplete="off">${escapeHTML(member.notes || "")}</textarea></div>
        </form>`;
}

async function loadMemberFormPlans(form) {
    const requestId = ++memberPlanRequest;
    form.dataset.planRequest = String(requestId);
    form.dataset.plansState = "loading";
    const container = form.querySelector("#member-plan-field");
    const submit = document.querySelector('[type="submit"][form="member-form"]');
    if (container) container.innerHTML = renderMemberPlanField("loading");
    if (submit) submit.disabled = true;

    try {
        const plans = await fetchActivePlans();
        if (!form.isConnected || form.dataset.planRequest !== String(requestId)) return;
        const status = plans.length ? "ready" : "empty";
        form.dataset.plansState = status;
        if (container) container.innerHTML = renderMemberPlanField(status, plans);
        form.elements.totalFees.value = "";
        if (submit) submit.disabled = status !== "ready";
        updateMemberAssignmentPreview(form);
        updateAddPayment(form, addPaymentDetails(form));
    } catch {
        if (!form.isConnected || form.dataset.planRequest !== String(requestId)) return;
        form.dataset.plansState = "error";
        if (container) container.innerHTML = renderMemberPlanField("error");
        form.elements.totalFees.value = "";
        if (submit) submit.disabled = true;
    }
}

/**
 * The Add / Edit member form. fromEnquiry (Join now, modules/enquiriesPage.js): { enquiryId, name, phone,
 * whatsappOptIn, consentAt } fills in the new member; the enquiry is marked Joined only after they are saved.
 */
function openMemberForm(memberId = "", fromEnquiry = null) {
    const member = memberId ? getMember(memberId) : null;
    if (memberId && !member) return toast("Member was not found.", "error");
    const isEdit = Boolean(member);
    openModal({
        title: isEdit ? "Edit member" : "Add member",
        subtitle: isEdit ? `Update ${member.name}'s profile and membership.` : "Name, phone, plan and payment. The rest can wait.",
        wide: true,
        body: renderMemberFormBody(member, isEdit ? "not-needed" : "loading"),
        footer: `<button class="button button-secondary" type="button" data-action="close-modal">Cancel</button><button class="button button-primary" type="submit" form="member-form" ${isEdit ? "" : "disabled"}>${isEdit ? "Save changes" : "Add member"}</button>`
    });
    const form = document.querySelector("#member-form");
    if (isEdit) {
        // The photo is saved on its own, so Save and Cancel here do not affect it.
        mountEditPhoto(form, rerenderAfterPhoto);
    } else {
        loadMemberFormPlans(form);
        mountFormPhoto(form);
        updateAddPayment(form);
        if (fromEnquiry) fillFromEnquiry(form, fromEnquiry);
        form.elements.name?.focus();
    }
}

function fillFromEnquiry(form, enquiry) {
    form.dataset.enquiryId = enquiry.enquiryId;
    form.elements.name.value = enquiry.name || "";
    form.elements.phone.value = enquiry.phone || "";
    // The visitor agreed on the staff phone when they enquired: that consent comes with them.
    if (enquiry.whatsappOptIn) {
        form.dataset.enquiryConsent = "true";
        const note = document.createElement("span");
        note.className = "helper-text";
        note.textContent = `WhatsApp messages: agreed when they enquired${enquiry.consentAt ? `, on ${formatDate(String(enquiry.consentAt).slice(0, 10))}` : ""}. They won't be asked again.`;
        form.elements.phone.closest(".field")?.append(note);
    }
}

const EXPIRY_PLACEHOLDER = "Choose a plan to see the expiry date";

// A grey input-sized placeholder shown while a select's options load.
function fieldSkeleton(label) {
    return `<div class="skeleton-field" role="status"><span class="sr-only">${escapeHTML(label)}</span><span class="skeleton-block" aria-hidden="true"></span></div>`;
}

// Records consent through the consent endpoint (migration 009), after the member exists.
async function recordFormConsent(memberId, optIn, source = "staff_form") {
    const member = getMember(memberId);
    if (!member || optIn === (member.whatsappOptIn === true)) return;
    try {
        await setWhatsAppConsentOnApi(memberId, optIn, source);
    } catch (error) {
        const failure = new Error(`Member saved, but WhatsApp consent was not recorded: ${String(error.message || "please try again").replace(/\.+$/, "")}. Press the button again to retry.`);
        failure.stage = "consent";
        throw failure;
    }
    if (currentView === "profile" && profileId === memberId) loadProfileConsent(memberId);
}

/**
 * The member's own WhatsApp consent, on the staff phone: "<Gym> may send you WhatsApp messages about
 * your membership. [I agree] [No thanks]". I agree is recorded with source member_desk (migration
 * 026); No thanks records nothing (new members start without consent). Resolves true when the
 * dialog is still open afterwards (false if staff closed it).
 */
function askMemberConsent(memberId) {
    const member = getMember(memberId);
    return new Promise((resolve) => {
        let settled = false;
        const done = (open) => { if (!settled) { settled = true; resolve(open); } };
        openModal(consentStepHtml({ gymName: state.gym.name, memberName: member?.name || "Member" }));
        onModalClose(() => done(false));
        const buttons = [...document.querySelectorAll("[data-member-consent]")];
        buttons.forEach((button) => button.addEventListener("click", async () => {
            if (button.dataset.memberConsent !== "yes") return done(true);
            buttons.forEach((item) => { item.disabled = true; });
            try {
                await setWhatsAppConsentOnApi(memberId, true, "member_desk");
                done(true);
            } catch (error) {
                buttons.forEach((item) => { item.disabled = false; });
                const box = document.querySelector("#member-consent-error");
                if (box) {
                    box.textContent = `${String(error.message || "The answer could not be saved").replace(/\.+$/, "")}. Tap I agree again, or No thanks to continue without it.`;
                    box.hidden = false;
                }
            }
        }));
    });
}

/**
 * After Add member saved the member, their plan and any payment: the consent step (skipped when they
 * agreed as an enquiry or already have consent), then "Member added" with Send welcome card and
 * Send receipt.
 */
async function finishAddMember(memberId, { paymentId = "", paid = 0, balance = 0 } = {}) {
    safePersist(null);
    let member = getMember(memberId);
    if (member && member.whatsappOptIn !== true) {
        const stillOpen = await askMemberConsent(memberId);
        safePersist(null);
        if (!stillOpen) return toast("Member added.");
    }
    member = getMember(memberId);
    const canWelcome = Boolean(member) && !welcomeBlocker(member);
    if (canWelcome) prepareWelcomeCard(member);
    openModal({ title: "Member added", subtitle: `${escapeHTML(member?.name || "The member")} is saved with their plan.`, ...addedActions({ memberId, canWelcome, paymentId, paid, balance }) });
}

function nameField(prefix, value, label = "Full name") {

    return `<div class="field"><label for="${prefix}-name">${escapeHTML(label)} *</label><input id="${prefix}-name" name="name" type="text" value="${escapeHTML(value)}" autocomplete="off" maxlength="200" placeholder="Member name" required aria-describedby="${prefix}-name-error"><span id="${prefix}-name-error" class="helper-text name-error" role="alert" hidden></span></div>`;
}

// ---------- Record payment ----------
// What the open form knows: each plan's balance due (from the database), which plan it is for,
// and whether it was opened from a member's row (then a fully paid member gets their paid status).
const paymentForms = new WeakMap();

async function openPaymentForm(memberId = "", membershipId = "") {
    let member = memberId ? getMember(memberId) : null;
    if (!member && memberId) {
        // Not loaded yet (for example Record payment on Expiring soon right after sign-in):
        // read the whole member from the database instead of guessing from the list row.
        try {
            member = await ensureMember(memberId);
        } catch (error) {
            return toast(error.message || "Member was not found.", "error");
        }
    }
    if (memberId && !member) return toast("Member was not found.", "error");
    const choices = [...state.members].sort((a, b) => a.name.localeCompare(b.name)).map((item) => `<option value="${escapeHTML(item.id)}" ${member?.id === item.id ? "selected" : ""}>${escapeHTML(item.name)}${item.memberCode ? ` · ${escapeHTML(item.memberCode)}` : ""}</option>`).join("");
    // One request key per opened form: a double tap or a retry saves the payment only once.
    openModal({
        title: t("recordPayment"),
        subtitle: t("paymentSubtitle"),
        body: `<form id="payment-form" autocomplete="off" class="form-grid" data-membership-id="${escapeHTML(membershipId)}" data-request-key="${escapeHTML(newRequestKey())}" novalidate>
            <div class="field full"><label for="form-memberId">${t("member")} *</label><select id="form-memberId" name="memberId" required><option value="">${t("selectMember")}</option>${choices}</select></div>
            <div class="field full" id="payment-plan-field" hidden><label for="form-membershipId">Plan</label><select id="form-membershipId" name="membershipId"></select><span class="helper-text">More than one plan has money due. Choose which one this payment is for.</span></div>
            <div class="payment-balance field full" id="payment-balance" role="status" aria-live="polite">${member ? "Checking the balance due…" : "Choose a member to see what is due."}</div>
            <div class="field"><label for="form-amount">${t("amountCollected")} *</label><input id="form-amount" name="amount" type="number" inputmode="decimal" min="0.01" step="0.01" required disabled aria-describedby="payment-amount-error"><span class="helper-text phone-error" id="payment-amount-error" role="alert" hidden></span></div>
            <div class="field"><label for="form-method">${t("paymentMethod")}</label><select id="form-method" name="method">${[["upi", "UPI"], ["cash", "Cash"], ["card", "Card"], ["other", "Other"]].map(([value, label]) => `<option value="${value}" ${value === "upi" ? "selected" : ""}>${label}</option>`).join("")}</select></div>
            <div class="field full" id="payment-qr-panel" aria-live="polite"></div>
            <div class="field" id="payment-utr-field"><label for="form-upiReference">UPI reference (UTR)</label><input id="form-upiReference" name="upiReference" type="text" inputmode="numeric" autocomplete="off" maxlength="12" pattern="[0-9]{12}" placeholder="12 digits, optional"><span class="helper-text">From the payer's UPI app. Stops the same payment being recorded twice.</span></div>
            ${setField("date", t("paidOn"), localISODate(), "date", true)}
            <div class="field full"><label for="form-notes">${t("note")}</label><textarea id="form-notes" name="notes" placeholder="Optional payment note"></textarea></div>
            <p class="note-box field full payment-verify-note" role="note"><strong>Check before you mark it paid.</strong> Gymffeine can't see your bank or UPI app. Make sure the money has arrived before you tap Mark as paid.</p>
            <div class="note-box payment-duplicate field full" id="payment-duplicate" role="alert" hidden><p id="payment-duplicate-text"></p><div class="payment-duplicate-actions"><button class="button button-secondary" type="button" data-action="close-modal">Cancel</button><button class="button button-primary" type="button" data-action="payment-record-again">Record again</button></div></div>
        </form>`,
        footer: `<button class="button button-secondary" data-action="close-modal" type="button">${t("cancel")}</button><button class="button button-primary" type="submit" form="payment-form" id="payment-submit" disabled>Mark as paid</button>`
    });
    const form = document.querySelector("#payment-form");
    paymentForms.set(form, { balances: [], owing: [], selected: null, payments: [], ready: false, fromRow: Boolean(memberId) });
    refreshPaymentQr(form);
    if (member) loadPaymentBalance(form, member.id);
}

function paymentFormMember(form) {
    return getMember(String(form.elements.memberId?.value || ""));
}

function refreshPaymentQr(form) {
    const member = paymentFormMember(form);
    const planName = paymentForms.get(form)?.selected?.membership?.plan_name || (member ? (getCurrentMembership(member.id) || member.currentMembership)?.plan_name : "") || "";
    updatePaymentQrPanel(form, { memberCode: member?.memberCode || "", planName });
}

function paymentBalanceNote(form, html, tone = "") {
    const note = form.querySelector("#payment-balance");
    if (!note) return;
    note.className = `payment-balance field full${tone ? ` is-${tone}` : ""}`;
    note.innerHTML = html;
}

// Save is possible only once the balance is known, something is due, and the amount fits.
function checkPaymentAmount(form) {
    const info = paymentForms.get(form);
    const amountInput = form.elements.amount;
    const error = form.querySelector("#payment-amount-error");
    const problem = info?.selected ? amountProblem(amountInput.value, info.selected.balance) : "";
    const show = Boolean(problem && amountInput.value !== "");
    if (error) { error.hidden = !show; error.textContent = show ? problem : ""; }
    amountInput.setAttribute("aria-invalid", String(show));
    const submit = document.querySelector("#payment-submit");
    // While "Record it again?" is showing, its own buttons answer it.
    const asking = form.querySelector("#payment-duplicate")?.hidden === false;
    if (submit) submit.disabled = !info?.ready || !info.selected || Boolean(problem) || form.dataset.saving === "true" || asking;
    return problem;
}

// The plan the form is for: its balance, and the amount filled in (never more than is due).
function applyPaymentPlan(form) {
    const info = paymentForms.get(form);
    const row = info.selected;
    form.dataset.membershipId = row.membership.id;
    const amountInput = form.elements.amount;
    amountInput.disabled = false;
    amountInput.max = String(row.balance);
    if (form.dataset.amountTouched !== "true" || Number(amountInput.value) > row.balance) amountInput.value = String(row.balance);
    paymentBalanceNote(form, `<strong>Balance due: ${escapeHTML(rupees(row.balance))}</strong><small>${escapeHTML(row.membership.plan_name || "Plan")} · fee ${escapeHTML(rupees(row.fee))}${row.paid > 0 ? ` · paid ${escapeHTML(rupees(row.paid))}` : ""}</small>`);
    checkPaymentAmount(form);
    refreshPaymentQr(form);
}

function showPaymentFullyPaid(form, balances) {
    const info = paymentForms.get(form);
    const latest = balances.at(-1);
    info.selected = null;
    form.dataset.membershipId = latest?.membership?.id || "";
    form.querySelector("#payment-plan-field").hidden = true;
    const amountInput = form.elements.amount;
    amountInput.value = "";
    amountInput.disabled = true;
    paymentBalanceNote(form, `<strong>Fully paid</strong><small>${escapeHTML(latest?.membership?.plan_name || "Plan")}: ${escapeHTML(rupees(latest?.fee || 0))} paid in full. Nothing more is due. Use Renew to collect for the next plan.</small>`, "paid");
    checkPaymentAmount(form);
}

// Opened from a member's row and nothing is due: their paid status instead of a form.
function showPaidStatus(member, balances) {
    const latest = balances.at(-1);
    openModal({
        title: "Fully paid",
        subtitle: escapeHTML(member?.name || ""),
        body: `<div class="paid-status" role="status"><span class="renew-tick" aria-hidden="true">✓</span><div><p><strong>Nothing is due.</strong></p><p>${escapeHTML(latest?.membership?.plan_name || "Their plan")}: ${escapeHTML(rupees(latest?.fee || 0))} paid in full.</p><p class="helper-text">To take money for the next plan, use Renew.</p></div></div>`,
        footer: `<button class="button button-secondary" type="button" data-action="close-modal">Close</button>${member ? `<button class="button button-primary" type="button" data-action="renew-member" data-id="${escapeHTML(member.id)}">Renew</button>` : ""}`
    });
}

// Reads the member's plans and payments from the database and works out what is due on each.
async function loadPaymentBalance(form, memberId) {
    const info = paymentForms.get(form);
    const request = String(Math.random());
    form.dataset.prefillRequest = request;
    Object.assign(info, { ready: false, selected: null });
    form.elements.amount.disabled = true;
    paymentBalanceNote(form, "Checking the balance due…");
    checkPaymentAmount(form);
    const facts = await loadWelcomeFacts(memberId);
    if (!form.isConnected || form.dataset.prefillRequest !== request) return;
    const member = getMember(memberId);
    if (facts.status !== "ready") {
        paymentBalanceNote(form, `<strong>The balance due could not be loaded.</strong><small>${escapeHTML(facts.message || "Close the form and try again.")}</small>`, "error");
        return;
    }
    const balances = balancesDue(facts.memberships, facts.payments);
    const preferred = form.dataset.membershipId || getCurrentMembership(memberId)?.id || member?.currentMembership?.id || "";
    const { selected, owing } = chooseMembership(balances, preferred);
    Object.assign(info, { balances, owing, selected, payments: facts.payments, ready: true });
    if (!balances.length) {
        paymentBalanceNote(form, "<strong>No plan assigned</strong><small>Nothing is due. Assign a plan first, then record its payment.</small>", "error");
        checkPaymentAmount(form);
        return;
    }
    if (!selected) {
        if (info.fromRow) { showPaidStatus(member, balances); return; }
        showPaymentFullyPaid(form, balances);
        return;
    }
    form.querySelector("#payment-plan-field").hidden = owing.length < 2;
    form.elements.membershipId.innerHTML = owing.map((row) => `<option value="${escapeHTML(row.membership.id)}" ${row === selected ? "selected" : ""}>${escapeHTML(row.membership.plan_name || "Plan")} · ${escapeHTML(formatDate(row.membership.start_date))} to ${escapeHTML(formatDate(row.membership.end_date))} · ${escapeHTML(rupees(row.balance))} due</option>`).join("");
    applyPaymentPlan(form);
}

function hidePaymentDuplicate(form) {
    const box = form.querySelector("#payment-duplicate");
    if (box) box.hidden = true;
    form.dataset.duplicateConfirmed = "false";
}

function onPaymentFormEdit(target) {
    const form = target.form;
    if (!form || form.id !== "payment-form") return false;
    const info = paymentForms.get(form);
    if (target.name === "amount") {
        form.dataset.amountTouched = "true";
        hidePaymentDuplicate(form);
        checkPaymentAmount(form);
    }
    if (target.name === "membershipId" && info) {
        info.selected = info.owing.find((row) => row.membership.id === target.value) || info.selected;
        form.dataset.amountTouched = "false";
        hidePaymentDuplicate(form);
        applyPaymentPlan(form);
    }
    if (target.name === "memberId" && target.matches("select")) {
        const member = paymentFormMember(form);
        form.dataset.membershipId = "";
        form.dataset.amountTouched = "false";
        form.elements.amount.value = "";
        form.querySelector("#payment-plan-field").hidden = true;
        hidePaymentDuplicate(form);
        if (info) info.fromRow = false;
        if (member) loadPaymentBalance(form, member.id);
        else {
            Object.assign(info, { ready: false, selected: null });
            paymentBalanceNote(form, "Choose a member to see what is due.");
            checkPaymentAmount(form);
        }
    }
    if (target.name === "upiReference") target.value = target.value.replace(/\D/g, "").slice(0, 12);
    refreshPaymentQr(form);
    return true;
}

function askDeleteMember(memberId) {
    const member = getMember(memberId);
    if (!member) return toast("Member was not found.", "error");
    openModal({
        title: "Delete member?",
        body: `<p class="confirm-copy">Delete <strong>${escapeHTML(member.name)}</strong>? They will be removed from the member list. Their payments and visits are kept, so your totals and receipts stay correct.</p>`,
        footer: `<button class="button button-secondary" data-action="close-modal">Cancel</button><button class="button button-danger" data-action="confirm-delete-member" data-id="${escapeHTML(member.id)}">Delete member</button>`
    });
}

function handleAction(action, target) {
    const id = target.dataset.id || "";
    switch (action) {
        case "close-modal": closeModal(); break;
        case "hide-setup": hideSetupChecklist(); render(); break;
        case "sign-out": signOut(); break;
        case "add-member": openMemberForm(); break;
        case "mobile-more": openMobileMenu(); break;
        case "edit-member": openMemberForm(id); break;
        case "profile": profileId = id; navigate("profile"); break;
        case "retry-whatsapp-auto":
            loadWhatsAppAuto().then(() => { if (currentView === "settings") render(); });
            break;
        case "retry-members":
            membersStatus = "loading";
            if (currentView === "members") render();
            refreshMembersFromApi();
            break;
        case "member-status":
            memberFilters = { ...memberFilters, filter: target.dataset.filter, page: 1 };
            saveUiPreferences({ memberFilter: target.dataset.filter });
            render();
            break;
        case "clear-member-filters":
            memberFilters = { ...memberFilters, search: "", filter: "all", page: 1 };
            saveUiPreferences({ memberFilter: "all" });
            render();
            break;
        case "delete-member": askDeleteMember(id); break;
        case "confirm-delete-member": {
            (async () => {
                try {
                    await deleteMemberOnApi(id);
                    await leaveRow(document.querySelector(`tr[data-row-profile="${CSS.escape(id)}"]`));
                    updateMemberCount();
                    refreshTotals();
                    state.attendance = state.attendance.filter((record) => record.memberId !== id);
                    closeModal();
                    safePersist("Member deleted: their payments and visits are kept.");
                } catch (error) {
                    toast(error.message || "Member could not be deleted.", "error");
                }
            })();
            break;
        }
        case "record-payment": openPaymentForm(id, target.dataset.membershipId || ""); break;
        case "payment-record-again": {
            // The owner saw "You recorded ₹X … a few minutes ago" and chose to record it again.
            const form = document.querySelector("#payment-form");
            if (form) {
                form.querySelector("#payment-duplicate").hidden = true;
                form.dataset.duplicateConfirmed = "true";
                form.requestSubmit();
            }
            break;
        }
        case "check-in":
            if (id) manualCheckIn(id, () => { rerenderAttendanceViews(); loadMemberAttendance(id, rerenderAttendanceViews); });
            else openCheckInByName();
            break;
        case "qr-check-in": navigate("scan"); break;
        // A renewal is a new plan in the database, starting after the current one ends.
        // One sheet: plan, price, new dates, payment and receipt. Saved in one transaction.
        case "renew-member": openRenewSheet(id, { onChanged: afterRenewal }); break;
        case "retry-summary": loadSummary(rerenderSummaryViews); render(); break;
        case "retry-render": render(); break;
        case "export-members": exportMembers(); break;
        case "export-payments": exportPayments(); break;
        case "export-renewals": exportRenewals(); break;
        case "export-retention": exportRetention(); break;
        case "export-analytics": exportAnalytics(); break;
        case "download-report": downloadReport(); break;
        case "download-workbook": downloadGymWorkbook(); break;
        case "delete-gym": openDeleteGymDialog(openModal); break;
        case "report-problem": {
            const url = reportProblemUrl({ view: currentView, version: APP_VERSION });
            if (url) window.open(url, "_blank", "noopener");
            break;
        }
        case "import-csv": openMemberImport(); break;
        case "copy-message": copyMessage(target.dataset.message || ""); break;
        // Receipts are numbered and kept by the server.
        case "receipt": openReceiptDialog(id); break;
        case "payment-void": askVoidPayment(id); break;
        default:
            if (!handleEnquiryAction(action, target, { openMemberForm, onChange: rerenderEnquiries })) handleHoldAction(action, target, afterHoldChange);
            break;
    }
}

function updateMemberFormDefaults(target) {
    const form = target.closest("form");
    if (!form) return;
    if (form.id === "member-form" && form.dataset.mode === "create" && target.name === "planId") {
        const option = target.selectedOptions[0];
        form.elements.totalFees.value = option?.value ? option.dataset.price : "";
        updateMemberAssignmentPreview(form);
    }
    if (form.id === "member-form" && target.name === "assignmentStartDate") {
        updateMemberAssignmentPreview(form);
    }
    if (form.id === "member-form" && form.dataset.mode === "create" && ["planId", "totalFees", "partAmount", "paymentChoice", "paymentMethod"].includes(target.name)) {
        updateAddPayment(form, addPaymentDetails(form));
        if (target.name === "paymentChoice" && target.value === "part") form.elements.partAmount?.focus();
    }
}

// What the UPI QR note says on Add member: the plan (the member code comes only after saving).
function addPaymentDetails(form) {
    return { memberCode: "", planName: form.elements.planId?.selectedOptions[0]?.dataset.name || "" };
}

function updateMemberAssignmentPreview(form) {
    const plan = form.elements.planId?.selectedOptions[0];
    const startDate = form.elements.assignmentStartDate?.value;
    const expiry = form.elements.assignmentEndDate;
    if (!expiry) return;
    const duration = Number(plan?.dataset.days || 0);
    expiry.value = plan?.value && startDate && duration > 0
        ? addDays(startDate, duration - 1)
        : "";
    const text = form.querySelector("#form-expiry-text");
    if (text) {
        text.textContent = expiry.value ? formatDate(expiry.value) : startDate ? EXPIRY_PLACEHOLDER : "Choose a start date to see the expiry date";
    }
}

function phoneDigits(phone) {
    if (isValidIndianPhone(phone)) return normalizeIndianPhone(phone);
    const digits = String(phone || "").replace(/\D/g, "");
    if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
    if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
    return digits;
}

async function saveMember(form) {
    const values = new FormData(form);
    const isNewMember = form.dataset.mode === "create";
    if (isNewMember && form.dataset.plansState !== "ready") {
        throw new Error(form.dataset.plansState === "empty"
            ? "No active membership plans available. Create a plan first."
            : "Unable to load membership plans. Please try again.");
    }
    const currentId = form.dataset.createdMemberId || form.dataset.id || "";
    const current = currentId ? getMember(currentId) : null;
    const typedName = cleanMemberName(values.get("name"));
    // A name is tidied when it is typed or changed; saving another field never rewrites an existing name.
    const name = current && typedName === current.name ? typedName : titleCaseName(typedName);
    const nameIssue = memberNameIssue(name);
    if (nameIssue) throw new Error(MEMBER_NAME_MESSAGES[nameIssue]);
    const enteredPhone = String(values.get("phone") || "").trim();
    if (!isValidIndianPhone(enteredPhone)) throw new Error("Enter a valid Indian mobile number: 10 digits starting with 6–9, optionally with +91.");
    const phone = normalizeIndianPhone(enteredPhone);
    const duplicate = state.members.find((member) => member.phone === phone && member.id !== (current?.id || ""));
    if (duplicate) throw new Error(`This phone number already belongs to ${duplicate.name}.`);
    const selectedOption = isNewMember ? form.elements.planId?.selectedOptions[0] : null;
    const planId = isNewMember
        ? form.dataset.pendingPlanId || selectedOption?.value || ""
        : current?.planId || "";
    if (isNewMember && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(planId)) {
        throw new Error("Select an active membership plan.");
    }
    const plan = isNewMember
        ? { id: planId, name: selectedOption?.dataset.name || "", price: Number(selectedOption?.dataset.price) }
        : null;
    const totalFees = isNewMember ? Number(values.get("totalFees")) : Number(current?.totalFees || 0);
    if (!Number.isFinite(totalFees) || totalFees < 0) throw new Error("Membership fees must be zero or more.");
    // Paid in full (the fee), Part payment (less than the fee) or Not yet.
    const payNow = isNewMember ? formPayment(form) : { amount: 0, balance: 0, method: "cash", problem: "" };
    if (payNow.problem) throw new Error(payNow.problem);
    const initialPayment = payNow.amount;
    const startDate = isNewMember
        ? form.dataset.pendingStartDate || form.elements.assignmentStartDate.value
        : current?.startDate || "";
    if (isNewMember && !startDate) throw new Error("Choose a membership start date.");
    // Start date, date of birth and fee: a future birthday is refused, the rest asked about once.
    if (!form.dataset.createdMemberId) {
        const checks = memberWarnings({
            dob: String(values.get("dob") || ""),
            ...(isNewMember ? { startDate, fee: values.get("totalFees"), planPrice: plan.price } : {})
        });
        if (checks.block) throw new Error(checks.block);
        if (!(await confirmWarnings(form, checks.warnings, { anchor: form.querySelector("#member-assignment-error") }))) return { cancelled: true };
    }

    const record = {
        memberCode: current?.memberCode || "",
        name,
        phone,
        email: String(values.get("email") || "").trim(),
        dob: String(values.get("dob") || ""),
        gender: String(values.get("gender") || ""),
        status: String(values.get("status") || current?.status || "active"),
        emergencyContact: String(values.get("emergencyContact") || "").trim(),
        whatsappOptIn: values.has("whatsappOptIn"),
        notes: String(values.get("notes") || "").trim(),
        followUpStatus: current?.followUpStatus || "pending"
    };

    // The server answers with the whole member (fees, payments, plan), stored as it is.
    const saved = current
        ? await updateMemberOnApi(current.id, record)
        : await createMemberOnApi(record);
    if (!saved?.id) throw new Error("The member was not returned by the backend.");
    let createdAssignment = null;
    if (isNewMember && !current) updateMemberCount();
    if (isNewMember) {
        form.dataset.createdMemberId = saved.id;
        form.dataset.id = saved.id;
        form.dataset.pendingPlanId = plan.id;
        form.dataset.pendingStartDate = startDate;
        form.dataset.assignmentPending = "true";
        const planSelect = form.elements.planId;
        const startDateInput = form.elements.assignmentStartDate;
        if (planSelect) planSelect.disabled = true;
        if (startDateInput) startDateInput.disabled = true;
        const submitButton = document.querySelector('[type="submit"][form="member-form"]');
        if (submitButton) submitButton.textContent = "Retry plan assignment";

        let assignment;
        const previousAssignments = await fetchMemberMembershipHistory(saved.id);
        assignment = previousAssignments.find((item) => item.plan_id === plan.id && item.start_date === startDate);
        if (!assignment) assignment = await createMemberPlanAssignment(saved.id, plan.id, startDate, totalFees);
        if (!assignment) throw new Error("The assignment API did not return the saved membership.");
        createdAssignment = assignment;
        const assignmentError = form.querySelector("#member-assignment-error");
        if (assignmentError) {
            assignmentError.hidden = true;
            assignmentError.textContent = "";
        }
        form.dataset.assignmentPending = "false";
        form.dataset.assignedStartDate = assignment.start_date;
        form.dataset.assignedEndDate = assignment.end_date;
    }

    if (createdAssignment) {
        setMemberCurrentMembership(saved.id, createdAssignment);
        // Shown at once; refreshTotals below reads the server's figure.
        const stored = getMember(saved.id);
        if (stored) stored.totalFees = Number(createdAssignment.total_fees ?? totalFees);
    }

    // Consent changes go through their own endpoint so the database records them in the history.
    // Consent the visitor gave when they enquired (Join now) is recorded as such.
    // Edit member: the consent box, recorded as staff. Add member: the member taps their own answer
    // after saving (finishAddMember), unless they already agreed when they enquired.
    if (!isNewMember) await recordFormConsent(saved.id, record.whatsappOptIn, "staff_form");
    else if (form.dataset.enquiryConsent === "true") await recordFormConsent(saved.id, true, "enquiry");
    if (isNewMember) await saveFormPhoto(form, saved.id);
    if (isNewMember && form.dataset.enquiryId) await linkEnquiryToMember(form.dataset.enquiryId, saved.id, rerenderEnquiries);

    if (initialPayment > 0) {
        form.dataset.paymentKey ||= newRequestKey();
        const { payment } = await createPayment({
            member_id: saved.id,
            membership_id: createdAssignment?.id || null,
            amount: initialPayment,
            paid_on: localISODate(),
            method: payNow.method,
            note: "Paid when they joined",
            idempotency_key: form.dataset.paymentKey
        });
        if (!payment) throw new Error("The payments API did not return the initial payment.");
        const mappedPayment = mapPayment(payment);
        if (form.dataset.paymentId !== payment.id) addPaidAmount(saved.id, mappedPayment.amount);
        form.dataset.paymentId = payment.id;
        try { saveUiPreferences({ renewMethod: payNow.method }); } catch { /* only a convenience */ }
        state.apiMemberPayments[saved.id] = [
            mappedPayment,
            ...(state.apiMemberPayments[saved.id] || []).filter((item) => item.id !== mappedPayment.id)
        ];
    }

    if (isNewMember) refreshTotals(saved.id);
    if (isNewMember) {
        await finishAddMember(saved.id, { paymentId: form.dataset.paymentId || "", paid: initialPayment, balance: payNow.balance });
        return;
    }
    closeModal();
    safePersist("Member updated.");
}

async function savePayment(form) {
    const info = paymentForms.get(form);
    const values = new FormData(form);
    const member = getMember(String(values.get("memberId") || ""));
    if (!member) throw new Error("Select a valid member.");
    if (!info?.ready) throw new Error("Wait for the balance due to load.");
    if (!info.selected) throw new Error("Already fully paid. Nothing more is due.");
    const amount = Number(values.get("amount"));
    const problem = amountProblem(amount, info.selected.balance);
    if (problem) { checkPaymentAmount(form); throw new Error(problem); }
    const method = String(values.get("method"));
    const upiReference = method === "upi" ? String(values.get("upiReference") || "").replace(/\s/g, "") : "";
    if (upiReference && !UTR_PATTERN.test(upiReference)) throw new Error("The UPI reference (UTR) must be 12 digits.");
    if (form.dataset.saving === "true") return;
    const submit = document.querySelector("#payment-submit");
    form.dataset.saving = "true";
    if (submit) { submit.disabled = true; submit.textContent = "Saving…"; }
    try {
        // The same amount for this member in the last 10 minutes: ask before recording it again.
        if (form.dataset.duplicateConfirmed !== "true") {
            const latest = await fetchMemberPayments(member.id).catch(() => info.payments || []);
            const duplicate = recentDuplicate(latest, { amount });
            if (duplicate) {
                const box = form.querySelector("#payment-duplicate");
                form.querySelector("#payment-duplicate-text").textContent = duplicateQuestion(duplicate, member.name);
                box.hidden = false;
                box.scrollIntoView?.({ block: "nearest" });
                return;
            }
        }
        let result;
        try {
            result = await createPayment({
                member_id: member.id,
                membership_id: info.selected.membership.id,
                amount,
                method,
                paid_on: String(values.get("date")),
                note: String(values.get("notes") || "").trim() || null,
                upi_reference: upiReference || null,
                idempotency_key: form.dataset.requestKey
            });
        } catch (error) {
            showPaymentRejection(form, member.id, error);
            return;
        }
        const saved = result?.payment;
        if (!saved) throw new Error("The payments API did not return the saved record.");
        const mapped = mapPayment(saved);
        if (!result.replayed && member.memberCode) addPaidAmount(member.id, mapped.amount);
        state.apiMemberPayments[member.id] = [mapped, ...(state.apiMemberPayments[member.id] || []).filter((item) => item.id !== mapped.id)];
        safePersist(null);
        loadPaymentsPage(() => { if (["payments", "overview"].includes(currentView)) render(); });
        refreshTotals(member.id);
        if (result.replayed) toast("This payment was already saved. Here is its receipt.");
        await openReceiptDialog(saved.id, { recorded: true });
    } finally {
        form.dataset.saving = "false";
        if (submit?.isConnected) { submit.textContent = "Mark as paid"; checkPaymentAmount(form); }
    }
}

// The server refused the payment: say why next to the amount, and show what is due now.
function showPaymentRejection(form, memberId, error) {
    const message = rejectionMessage(error);
    const info = paymentForms.get(form);
    if (error?.code === "fully_paid") {
        loadPaymentBalance(form, memberId);
    } else if (error?.code === "over_balance" && info?.selected && error.details?.balance_due !== undefined) {
        info.selected.balance = Number(error.details.balance_due);
        applyPaymentPlan(form);
    }
    const errorText = form.querySelector("#payment-amount-error");
    if (errorText) { errorText.textContent = message; errorText.hidden = false; }
    toast(message, "error");
}

// Void (owner only): find the payment in what is loaded, ask why, then reload balances and lists.
function askVoidPayment(paymentId) {
    const fromPage = paymentsPage.payments.find((row) => row.id === paymentId);
    const fromMember = Object.values(state.apiMemberPayments).flat().find((row) => row.id === paymentId);
    const memberId = fromPage?.member_id || fromMember?.memberId || "";
    const payment = fromPage
        ? { id: fromPage.id, receipt_number: fromPage.receipt_number, amount: fromPage.amount, memberName: fromPage.member ? displayName(fromPage.member.full_name) : "" }
        : fromMember ? { id: fromMember.id, receiptNumber: fromMember.receiptNumber, amount: fromMember.amount, memberName: getMember(memberId)?.name || "" } : null;
    if (!payment) return toast("That payment is not loaded. Open the Payments page and try again.", "error");
    openVoidDialog(payment, ({ payment: voided }) => {
        if (voided && memberId) {
            const mapped = mapPayment(voided);
            state.apiMemberPayments[memberId] = (state.apiMemberPayments[memberId] || []).map((row) => (row.id === mapped.id ? mapped : row));
        }
        loadPaymentsPage(() => { if (["payments", "overview"].includes(currentView)) render(); });
        refreshTotals(memberId);
        render();
    });
}

// After an import: every member, plan, membership and payment it added is reloaded.
function afterMemberImport() {
    membersStatus = "loading";
    refreshMembersFromApi().then(() => render());
    loadAllMemberships(() => render());
    refreshTotals();
    loadExpiringMemberships();
    loadPaymentsPage(() => { if (["payments", "overview"].includes(currentView)) render(); });
    if (currentView === "plans") loadPlans(renderPlansIfCurrent);
}

// A member's current membership status for exports, from the database.
function exportStatus(member) {
    const label = STATUS_LABELS[member.memberStatus] || getCurrentMembership(member.id)?.effective_status || "No plan";
    return member.status === "suspended" ? `${label} (blocked)` : label;
}

function memberExportRow(member) {
    const membership = getCurrentMembership(member.id);
    return {
        memberCode: member.memberCode || member.id,
        name: member.name,
        phone: member.phone,
        email: member.email || "",
        joinedAt: member.joinedAt,
        plan: planNameFor(member),
        startDate: membership?.start_date || member.startDate || "",
        expiryDate: membership?.end_date || member.expiryDate || ""
    };
}

function exportMembers() {
    runExport("members.csv", state.members.map((member) => ({
        ...memberExportRow(member),
        status: exportStatus(member),
        totalFees: member.totalFees,
        amountPaid: Math.max(0, Number(member.totalFees || 0) - memberBalance(member)),
        outstanding: memberBalance(member)
    })));
}

// Every payment of the gym from the database, newest first, 100 per request.
async function fetchAllPayments() {
    const payments = [];
    for (let page = 1; ; page += 1) {
        const response = await apiClient.get("/api/payments", { params: { page, limit: 100 } });
        const rows = response?.data?.payments || [];
        payments.push(...rows);
        const total = Number(response?.data?.pagination?.total ?? payments.length);
        if (!rows.length || payments.length >= total) return payments;
    }
}

// Voided payments are listed with their status (receipt numbers stay complete) and are not money collected.
function paymentExportRow(payment) {
    return {
        receiptNumber: payment.receipt_number,
        date: payment.paid_on,
        memberName: payment.member ? displayName(payment.member.full_name) : "Removed member",
        memberCode: payment.member?.member_code || "",
        amount: Number(payment.amount),
        method: methodLabel(payment.method),
        status: payment.status === "voided" ? "Voided" : payment.refunded_at ? "Refunded" : "Paid",
        voided: payment.status === "voided" ? voidSummary(payment) : "",
        upiReference: payment.upi_reference || "",
        note: payment.note || ""
    };
}

async function exportPayments() {
    try {
        runExport("payments.csv", (await fetchAllPayments()).map(paymentExportRow));
    } catch (error) {
        toast(error.message || "Payments could not be loaded for the export.", "error");
    }
}

// Renewals: every plan after a member's first one.
function renewalRows() {
    return renewalMemberships().map((membership) => {
        const member = getMember(membership.member_id);
        return {
            memberCode: member?.memberCode || "",
            memberName: member?.name || "Removed member",
            renewedOn: String(membership.created_at || "").slice(0, 10),
            plan: membership.plan_name,
            startDate: membership.start_date,
            endDate: membership.end_date,
            fee: Number(membership.total_fees ?? membership.price ?? 0)
        };
    });
}

function exportRenewals() {
    runExport("renewals.csv", renewalRows());
}

function exportRetention() {
    runExport("retention-followups.csv", retentionRows().map(({ member, lastVisit, days, reasons }) => ({
        memberCode: member.memberCode || member.id,
        name: member.name,
        phone: member.phone,
        lastVisit: lastVisit || "",
        daysInactive: days ?? "",
        expiryDate: getCurrentMembership(member.id)?.end_date || member.expiryDate || "",
        reasons: reasons.join("; "),
        followUpStatus: member.followUpStatus || "pending"
    })));
}

function exportAnalytics() {
    const summary = currentSummary().data;
    if (!summary) return toast("The gym's totals are still loading. Try again in a moment.", "error");
    runExport("analytics-summary.csv", [
        { metric: "Total members", value: summary.total_members },
        { metric: "Active members", value: summary.active_members },
        { metric: "New members this month", value: summary.new_members_this_month },
        { metric: "Renewed (plans ended in the last 30 days)", value: summary.renewed_last_30_days },
        { metric: "Plans ended in the last 30 days", value: summary.due_last_30_days },
        { metric: "Collected this month", value: summary.collected_this_month },
        { metric: "Collected all time", value: summary.collected_all_time },
        { metric: "Outstanding balance", value: summary.outstanding_total },
        { metric: "Members with a balance", value: summary.members_with_balance },
        { metric: "Inactive members (14 days)", value: summary.inactive_members },
        { metric: "Check-ins, last 60 days", value: state.attendance.length }
    ]);
}

function attendanceRow(record) {
    const member = getMember(record.memberId);
    return {
        date: visitDay(record),
        time: new Intl.DateTimeFormat("en-IN", { timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(record.checkedInAt)),
        memberCode: member?.memberCode || record.memberCode || "",
        memberName: member?.name || record.memberName || "Removed member",
        phone: member?.phone || "",
        method: record.source,
        membershipStatus: record.status || ""
    };
}

// One day's check-ins: from the 60-day feed, or from the database for older days.
async function attendanceForDay(day) {
    const feedStart = addDays(indiaISODate(), -59);
    if (day >= feedStart) return state.attendance.filter((record) => visitDay(record) === day);
    const response = await apiClient.get("/api/attendance", { params: { date: day } });
    return (response?.data || []).map((row) => ({ memberId: row.member_id, memberName: row.member ? displayName(row.member.full_name) : "", memberCode: row.member?.member_code, checkedInAt: row.checked_in_at, checkInDate: row.check_in_date, source: row.method, status: row.membership_status_at_check_in }));
}

async function downloadReport() {
    const type = document.querySelector("#report-type")?.value;
    const date = document.querySelector("#report-date")?.value || indiaISODate();
    const today = indiaISODate();
    const filename = `${type || "report"}.csv`;
    try {
        let rows = [];
        if (type === "attendance-daily") rows = (await attendanceForDay(date)).map(attendanceRow);
        else if (type === "attendance-monthly") rows = state.attendance.filter((record) => visitDay(record).slice(0, 7) === today.slice(0, 7)).map(attendanceRow);
        else if (type === "revenue") {
            rows = (await fetchAllPayments()).map(paymentExportRow);
        } else if (type === "outstanding") rows = state.members.filter((member) => memberBalance(member) > 0).map((member) => ({ memberCode: member.memberCode || member.id, name: member.name, phone: member.phone, totalFees: member.totalFees, outstanding: memberBalance(member) }));
        else if (type === "memberships") rows = state.members.map((member) => ({ ...memberExportRow(member), status: exportStatus(member) }));
        else if (type === "renewals") rows = renewalRows();
        else if (type === "inactive") rows = retentionRows().filter((row) => row.days !== null && row.days >= 14).map(({ member, lastVisit }) => ({ ...memberExportRow(member), lastVisit: lastVisit || "No visit in 60 days" }));
        runExport(filename, rows);
    } catch (error) {
        toast(error.message || "The report could not be made.", "error");
    }
}

function runExport(filename, rows) {
    try {
        downloadCSV(filename, rows);
        toast(`${filename} downloaded.`);
    } catch (error) {
        toast(error.message || "Unable to export CSV.", "error");
    }
}

async function copyMessage(message) {
    try {
        await navigator.clipboard.writeText(message);
        toast("Preview copied. It has not been sent.");
    } catch {
        toast("Clipboard access is unavailable in this browser.", "error");
    }
}

// Everything on the Settings form is saved for the gym in the database, for every device.
async function saveSettings(form) {
    const values = new FormData(form);
    let changes;
    if (form.dataset.section === "payments") {
        const upiId = String(values.get("upiId") || "").trim();
        const upiProblem = upiIdProblem(upiId);
        if (upiProblem) throw new Error(upiProblem);
        const upiPayeeName = String(values.get("upiPayeeName") || "").trim();
        if (upiPayeeName.length > 100) throw new Error("The name shown to payers must be 100 characters or fewer.");
        changes = { upi_id: upiId || null, upi_payee_name: upiPayeeName || null };
    } else {
        const phone = String(values.get("phone") || "").trim();
        if (phone && (phoneDigits(phone).length < 10 || phoneDigits(phone).length > 15)) throw new Error("Enter a valid gym phone number.");
        const name = String(values.get("name") || "").trim();
        if (!name) throw new Error("Gym name is required.");
        const address = String(values.get("address") || "").trim();
        const language = String(values.get("language") || "en");
        if (!isSupportedLanguage(language)) throw new Error("Choose English, Hindi or Marathi.");
        const dateFormat = values.get("dateFormat") === "DD/MM/YYYY" ? "DD/MM/YYYY" : "DD MMM YYYY";
        changes = { name, phone: phone || null, address: address || null, language, date_format: dateFormat };
    }
    const submit = form.querySelector('[type="submit"]');
    if (submit) submit.disabled = true;
    try {
        await saveGymSettingsOnApi(changes);
    } finally {
        if (submit?.isConnected) submit.disabled = false;
    }
    safePersist("Settings saved.");
}

async function handleSubmit(event) {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (handleAuthPasswordSubmit(event) || handleTermsSubmit(event) || handleRenewSubmit(event) || handleHoldSubmit(event)) return;
    if (form.id === "delete-gym-form") {
        event.preventDefault();
        await submitDeleteGym(form, activeSession, closeModal);
        return;
    }
    if (form.id === "change-password-form") {
        event.preventDefault();
        await submitChangePassword(form, (session) => { activeSession = { ...activeSession, ...session }; });
        return;
    }
    if (form.id === "login-form") {
        event.preventDefault();
        const errorElement = document.querySelector("#auth-error");
        const submit = form.querySelector('[type="submit"]');
        // One sign-in at a time: a second tap would only use up the sign-in limit.
        if (submit?.disabled) return;
        errorElement.hidden = true;
        if (submit) submit.disabled = true;
        try {
            const result = await apiClient.post("/api/auth/login", {
                email: form.elements.email.value.trim(),
                password: form.elements.password.value,
                // Unticked (a shared computer): the session ends when the browser is closed.
                remember: form.elements.remember?.checked !== false
            });
            acceptSession(result.data);
        } catch (error) {
            errorElement.textContent = error.message || "Sign in failed.";
            errorElement.hidden = false;
        } finally {
            if (submit) submit.disabled = false;
        }
        return;
    }
    if (form.id === "create-gym-form") {
        event.preventDefault();
        const errorElement = document.querySelector("#gym-error");
        errorElement.hidden = true;
        try {
            const result = await apiClient.post("/api/auth/gym", { name: form.elements.name.value.trim() });
            activeSession = { ...activeSession, gym: result.data.gym };
            startAuthenticatedApp(activeSession);
        } catch (error) {
            errorElement.textContent = error.message || "The gym could not be created.";
            errorElement.hidden = false;
        }
        return;
    }
    if (form.id === "membership-assignment-form") {
        event.preventDefault();
        await submitMembershipAssignment(form, render);
        return;
    }
    if (form.id === "plan-form") {
        event.preventDefault();
        await handlePlanSubmit(form, renderPlansIfCurrent);
        return;
    }
    if (form.id === "welcome-template-form") {
        event.preventDefault();
        await handleWelcomeTemplateSubmit(form);
        return;
    }
    if (form.id === "whatsapp-auto-form") {
        event.preventDefault();
        await saveWhatsAppAuto(form, () => { if (currentView === "settings") render(); });
        return;
    }
    if (form.id === "renewal-settings-form" || form.id === "hold-settings-form") {
        event.preventDefault();
        await saveRenewalSettings(form, () => { if (currentView === "settings") render(); });
        return;
    }
    if (form.id === "attendance-settings-form") {
        event.preventDefault();
        await saveAttendanceSettings(form, rerenderForCheckinMethod);
        return;
    }
    if (form.id === "reminder-template-form") {
        event.preventDefault();
        await handleReminderTemplateSubmit(form);
        return;
    }
    if (form.id === "enquiry-template-form") {
        event.preventDefault();
        await handleEnquiryTemplateSubmit(form);
        return;
    }
    const handlers = {
        "member-form": saveMember,
        "payment-form": savePayment,
        "settings-form": saveSettings
    };
    const handler = handlers[form.id];
    if (!handler) return;
    event.preventDefault();
    if (form.id === "member-form") {
        const nameValid = validateMemberName(form, true);
        const phoneValid = validateMemberPhone(form, true);
        if (!nameValid || !phoneValid) return;
    }
    if (!form.reportValidity()) return;
    if (form.id === "member-form") {
        if (memberSaving) return;
        memberSaving = true;
        form.dataset.submitting = "true";
        const submitButton = document.querySelector(`[type="submit"][form="${form.id}"]`);
        if (submitButton) submitButton.disabled = true;
        try {
            await handler(form);
        } catch (error) {
            if (error?.stage === "consent") {
                const errorElement = form.querySelector("#member-assignment-error");
                if (errorElement) {
                    errorElement.textContent = error.message;
                    errorElement.hidden = false;
                }
                if (submitButton) submitButton.textContent = "Retry saving consent";
                toast(error.message, "error");
            } else if (form.id === "member-form" && form.dataset.createdMemberId && form.dataset.assignmentPending === "true") {
                const assignmentError = form.querySelector("#member-assignment-error");
                const message = `Member was saved, but plan assignment failed: ${error.message || "Please retry."} The form will retry assignment without creating another member.`;
                if (assignmentError) {
                    assignmentError.textContent = message;
                    assignmentError.hidden = false;
                }
                toast(message, "error");
            } else {
                toast(error.message || "Please check the form and try again.", "error");
            }
        } finally {
            memberSaving = false;
            form.dataset.submitting = "false";
            if (submitButton?.isConnected) {
                // Edit member has no plans to load (data-plans-state="not-needed").
                submitButton.disabled = form.dataset.plansState !== "ready" && form.dataset.plansState !== "not-needed";
            }
        }
        return;
    }
    try {
        await handler(form);
    } catch (error) {
        toast(error.message || "Please check the form and try again.", "error");
    }
}

document.addEventListener("click", (event) => {
    // Members: a tap anywhere on a row (outside its buttons and menu) opens the profile.
    const memberRow = event.target.closest("tr[data-row-profile]");
    if (memberRow && !event.target.closest("button, a, input, select, label, .row-menu-wrap")) {
        profileId = memberRow.dataset.rowProfile;
        navigate("profile");
        return;
    }
    const addQr = event.target.closest('#member-form [data-add="qr"]');
    if (addQr) { toggleAddQr(addQr.form, addPaymentDetails(addQr.form)); return; }
    // The WhatsApp link still opens normally; this only records and animates the reminder.
    const reminderLink = event.target.closest("a[data-remind-key]");
    if (reminderLink) {
        recordReminderClick(reminderLink);
        return;
    }
    // Lapsed members: logging a renewal message as its WhatsApp link opens.
    if (currentView === "renewals" && handleLapsedClick(event.target, rerenderLapsed)) return;
    if (!event.target.closest(".account-wrap")) closeAccountMenu();
    if (!event.target.closest(".row-menu-wrap")) closeRowMenus();
    const enquiryLink = event.target.closest("[data-enquiry-whatsapp]");
    if (enquiryLink) { recordEnquiryMessage(enquiryLink.dataset.enquiryWhatsapp, rerenderEnquiries); return; }
    const enquiryTabButton = event.target.closest("[data-enquiry-tab]");
    if (enquiryTabButton) { navigate("enquiries", enquiryTabButton.dataset.enquiryTab); return; }
    const followLink = event.target.closest("[data-followup-message]");
    if (followLink) { recordFollowUpMessage(followLink); return; }
    const sectionButton = event.target.closest("[data-settings-section]");
    if (sectionButton) {
        showSettingsSection(sectionButton.dataset.settingsSection, true);
        render();
        page.focus({ preventScroll: true });
        window.scrollTo({ top: 0 });
        return;
    }
    if (event.target.closest("[data-settings-back]")) {
        showSettingsList();
        render();
        window.scrollTo({ top: 0 });
        return;
    }
    const tabButton = event.target.closest("[data-renewals-tab]");
    if (tabButton) { navigate("renewals", tabButton.dataset.renewalsTab); return; }
    const viewLink = event.target.closest("[data-view]");
    if (viewLink) { navigate(viewLink.dataset.view, viewLink.dataset.tab || viewLink.dataset.section); return; }
    const action = event.target.closest("[data-action]");
    if (action) {
        // "Try again" always asks the server, never a saved answer.
        if (action.dataset.action.startsWith("retry")) clearApiCache();
        if (action.dataset.action === "account-menu") {
            toggleAccountMenu();
            return;
        }
        if (action.dataset.action === "row-menu") {
            toggleRowMenu(action);
            return;
        }
        if (action.closest(".row-menu")) closeRowMenus();
        if (action.dataset.action === "retry-lapsed") {
            loadLapsed(renewalsTab, rerenderLapsed);
            return;
        }
        if (action.dataset.action === "retry-consent-history") {
            loadProfileConsent(action.dataset.id);
            return;
        }
        if (action.dataset.action === "retry-expiring") {
            loadExpiringMemberships();
            return;
        }
        if (action.dataset.action === "retry-member-plans") {
            const form = document.querySelector("#member-form");
            if (form && form.dataset.mode === "create") loadMemberFormPlans(form);
            return;
        }
        // Synchronous up to window.open / navigator.share, so phones treat it as the user's tap.
        if (handleUpiPaymentAction(action.dataset.action, action)) return;
        // "Add photo" on a check-in card pauses the card and the scanner camera first.
        if (handlePhotoAction(action.dataset.action, action, rerenderAfterPhoto, {
            beforeAdd: (element) => (element.dataset.context === "checkin" ? pauseCheckinForPhoto() : () => {})
        })) return;
        if (handleAttendanceAction(action.dataset.action, action, rerenderAttendanceViews)) return;
        if (handleCheckinSettingsAction(action.dataset.action, action, rerenderForCheckinMethod)) return;
        if (action.dataset.action === "open-upi-settings") {
            closeModal();
            navigate("settings", "payments");
            return;
        }
        if (action.dataset.action === "retry-payments") {
            loadPaymentsPage(() => { if (currentView === "payments") render(); });
            return;
        }
        if (action.dataset.action.startsWith("welcome-")) {
            handleWelcomeAction(action.dataset.action, action, rerenderAfterWelcome);
            return;
        }
        if (handleReminderTemplateAction(action.dataset.action, () => { if (currentView === "settings") render(); })) return;
        if (handleEnquiryTemplateAction(action.dataset.action, () => { if (currentView === "settings") render(); })) return;
        if (handleLocalDataAction(action.dataset.action, afterLocalDataMove)) return;
        if (handleImportAction(action.dataset.action, action, afterMemberImport)) return;
        if (action.dataset.action === "previous-members-page" || action.dataset.action === "next-members-page") {
            const pageDelta = action.dataset.action === "next-members-page" ? 1 : -1;
            const pages = Math.max(1, Math.ceil(filterMembers(memberFilters).length / MEMBERS_PAGE_SIZE));
            memberFilters.page = Math.min(pages, Math.max(1, memberFilters.page + pageDelta));
            renderMembersResults();
            document.querySelector("#members-results")?.scrollIntoView({ block: "start", behavior: "smooth" });
            return;
        }
        if (handleMembershipAction(action.dataset.action, action)) return;
        if (handlePlanAction(action.dataset.action, action, renderPlansIfCurrent)) return;
        handleAction(action.dataset.action, action);
    }
});

document.addEventListener("submit", handleSubmit);
/**
 * Signs out everywhere it matters: the server revokes the session and clears the refresh and
 * "keep me signed in" cookies, then this page forgets its token and reloads to the sign-in screen.
 */
async function signOut() {
    recordSignIn({ reason: "signed_out" });
    clearSessionHint();
    try {
        await apiClient.post("/api/auth/logout", {});
    } catch (error) {
        console.error("Gymffeine could not revoke the current session.", error);
        saveAuthNotice("You are signed out on this device, but the server could not revoke the session. Contact your administrator.");
    } finally {
        clearAuthSession();
        activeSession = null;
        window.location.reload();
    }
}
// Sign out from the screens before the app: new gym, Terms, and a gym scheduled for deletion.
for (const button of document.querySelectorAll("[data-sign-out]")) button.addEventListener("click", signOut);
document.addEventListener("change", (event) => {
    const target = event.target;
    if (target.closest("#modal-root") && handleImportChange(target)) return;
    if (handleWelcomeTemplateEvent(target)) return;
    if (syncHoldFeeField(target)) return;
    if (handleReminderTemplateEvent(target)) return;
    if (handleEnquiryTemplateEvent(target)) return;
    if (onPaymentFormEdit(target)) return;
    if (target.id === "visits-date" && target.value) { selectVisitsDay(target.value, () => { if (currentView === "scan") render(); }); return; }
    if (target.closest("#modal-root")) updateMemberFormDefaults(target);
    if (target.matches("#membership-assignment-form [name='plan_id'], #membership-assignment-form [name='start_date']")) updateAssignmentForm(target);
    if (target.id === "plan-status-filter") { setPlanStatus(target.value, renderPlansIfCurrent); return; }
    if (target.id === "form-duration_choice") { updatePlanDurationField(target); return; }
    if (target.id === "form-duration_days") { updatePlanHoldDefault(target.form); return; }
    if (target.id === "member-filter") {
        memberFilters.filter = target.value;
        memberFilters.page = 1;
        saveUiPreferences({ memberFilter: target.value });
        renderMembersResults();
    }
    if (target.id === "member-sort") {
        memberFilters.sort = target.value;
        memberFilters.page = 1;
        saveUiPreferences({ memberSort: target.value });
        renderMembersResults();
    }
    if (target.id === "renewal-filter") {
        document.querySelectorAll("[data-renewal-row]").forEach((row) => {
            const days = Number(row.dataset.days);
            const value = target.value;
            row.hidden = value === "all" ? false : value === "expired" ? days >= 0 : value === "today" ? days !== 0 : value === "3" ? days < 1 || days > 3 : value === "7" ? days < 1 || days > 7 : days < 1 || days > 30;
        });
    }
    if (target.id === "payment-method-filter" || target.id === "payment-date-filter") filterPaymentRows();
    if (target.classList.contains("followup-select")) {
        const member = getMember(target.dataset.id);
        if (member) saveFollowUpStatus(member, target);
    }
});

document.addEventListener("input", (event) => {
    const target = event.target;
    if (target.id === "welcome-body") { handleWelcomeTemplateEvent(target); return; }
    if (target.id === "reminder-body") { handleReminderTemplateEvent(target); return; }
    if (target.id === "enquiry-template-body") { handleEnquiryTemplateEvent(target); return; }
    if (target.dataset.importNew !== undefined) { handleImportChange(target); return; }
    if (target.id === "checkin-search") { searchCheckInMembers(target.value); return; }
    if (target.form?.id === "member-form" && ["totalFees", "partAmount"].includes(target.name)) { updateAddPayment(target.form, addPaymentDetails(target.form)); return; }
    if (target.form?.id === "payment-form" && ["amount", "upiReference"].includes(target.name)) { onPaymentFormEdit(target); return; }
    if (target.id === "setting-upiId" || target.id === "setting-upiPayeeName") { updateUpiTestQr(target.form); return; }
    if (target.matches('#member-form [name="phone"]')) {
        target.value = target.value.replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "").slice(0, 13);
        validateMemberPhone(target.form, false);
    }
    if (target.matches('#member-form [name="name"]')) {
        validateMemberName(target.form, target.getAttribute("aria-invalid") === "true");
    }
    if (target.matches("#membership-assignment-form [name='start_date']")) updateAssignmentForm(target);
    if (target.id === "member-search") {
        memberFilters.search = target.value;
        memberFilters.page = 1;
        renderMembersResults();
    }
    if (target.id === "plan-search") setPlanSearch(target.value, renderPlansIfCurrent);
    if (target.id === "attendance-search") {
        const query = target.value.toLowerCase();
        document.querySelectorAll("[data-attendance-row]").forEach((row) => { row.hidden = !row.textContent.toLowerCase().includes(query); });
    }
    if (target.id === "payment-search") {
        filterPaymentRows();
    }
});

// Settings: redraw the ₹1 test QR as the UPI ID or payee name is typed.
function updateUpiTestQr(form) {
    const panel = form?.querySelector("#upi-test-qr");
    if (!panel) return;
    const upiId = String(form.elements.upiId.value || "").trim();
    const problem = upiIdProblem(upiId);
    const error = form.querySelector("#setting-upiId-error");
    if (error) {
        error.textContent = problem;
        error.hidden = !problem;
    }
    form.elements.upiId.setAttribute("aria-invalid", String(Boolean(problem)));
    panel.innerHTML = problem ? "" : renderUpiTestQr(upiId, String(form.elements.upiPayeeName.value || "").trim());
}

// "WhatsApp" on a follow-up: the link opens WhatsApp by itself. Here the member is marked Contacted
// (only if still Pending: a status someone set is never overwritten) and the message goes into their
// WhatsApp history.
async function recordFollowUpMessage(link) {
    const member = getMember(link.dataset.followupMessage);
    if (!member) return;
    const body = new URL(link.href).searchParams.get("text") || "";
    if ((member.followUpStatus || "pending") === "pending") {
        try {
            await updateMemberFieldsOnApi(member.id, { follow_up_status: "contacted" });
        } catch (error) {
            toast(`WhatsApp opened, but ${member.name} was not marked Contacted: ${error.message || "please try again"}`, "error");
        }
    }
    try {
        await apiClient.post(`/api/members/${member.id}/whatsapp-messages`, { reminder_type: "inactive", language: getLanguage(), body });
    } catch (error) {
        toast(`WhatsApp opened, but the message was not added to the history: ${error.message || "please try again"}`, "error");
    }
    if (currentView === "renewals") render();
}

async function saveFollowUpStatus(member, select) {
    const previous = member.followUpStatus || "pending";
    select.disabled = true;
    try {
        if (member.memberCode) await updateMemberFieldsOnApi(member.id, { follow_up_status: select.value });
        else member.followUpStatus = select.value;
        safePersist("Follow-up status updated.");
    } catch (error) {
        select.value = previous;
        toast(error.message || "Follow-up status could not be saved.", "error");
    } finally {
        if (select.isConnected) select.disabled = false;
    }
}

function validateMemberName(form, showError) {
    const input = form?.elements?.name;
    const error = form?.querySelector(".name-error");
    if (!input || !error) return true;
    const issue = memberNameIssue(input.value);
    error.textContent = issue ? MEMBER_NAME_MESSAGES[issue] : "";
    error.hidden = !issue || !showError;
    input.setAttribute("aria-invalid", String(Boolean(issue) && showError));
    return !issue;
}

function validateMemberPhone(form, showError) {
    const input = form?.elements?.phone;
    const error = form?.querySelector(".phone-error");
    if (!input || !error) return true;
    const valid = isValidIndianPhone(input.value);
    error.hidden = valid || !showError;
    input.setAttribute("aria-invalid", String(!valid && showError));
    return valid;
}

document.addEventListener("keydown", (event) => {
    const target = event.target;
    if (target.matches?.('#member-form [name="phone"]')
        && !event.ctrlKey && !event.metaKey && !event.altKey
        && event.key.length === 1
        && !/[0-9]/.test(event.key)
        && !(event.key === "+" && target.value.length === 0)) {
        event.preventDefault();
    }
});

function filterPaymentRows() {
    const query = (document.querySelector("#payment-search")?.value || "").toLowerCase();
    const method = document.querySelector("#payment-method-filter")?.value || "all";
    const date = document.querySelector("#payment-date-filter")?.value || "";
    document.querySelectorAll("[data-payment-row]").forEach((row) => {
        row.hidden = !row.textContent.toLowerCase().includes(query)
            || (method !== "all" && row.dataset.method !== method)
            || (date && row.dataset.date !== date);
    });
}

function openMobileMenu() {
    document.querySelector("#sidebar").classList.add("open");
    document.querySelector("#mobile-scrim").classList.add("visible");
    document.querySelector("#mobile-menu").setAttribute("aria-expanded", "true");
}

document.querySelector("#mobile-menu").addEventListener("click", openMobileMenu);
document.querySelector("#mobile-scrim").addEventListener("click", closeMobileMenu);
document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && document.querySelector(".row-menu:not([hidden])")) {
        const opener = document.querySelector(".row-menu:not([hidden])")?.closest(".row-menu-wrap")?.querySelector(".row-menu-button");
        closeRowMenus();
        opener?.focus();
    } else if (event.key === "Escape" && document.querySelector("#account-menu")?.hidden === false) {
        closeAccountMenu();
        document.querySelector("#account-button")?.focus();
    } else if (event.key === "Escape" && document.querySelector("#sidebar").classList.contains("open")) {
        closeMobileMenu();
        document.querySelector("#mobile-menu").focus();
    }
});
document.querySelector("#import-file").addEventListener("change", (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) handleImportFile(file);
});

async function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    try {
        await navigator.serviceWorker.register("/sw.js");
    } catch (error) {
        console.error("Gymffeine could not register its service worker.", error);
        toast("Offline app setup failed. The app will still work while online.", "error");
    }
}

startErrorReporting({ view: () => currentView });
watchDialogAutofill();
watchAuthCheck();
// Every new access token (sign-in, refresh) is kept in the saved note; cleared with the session.
onSessionChange(saveSessionToken);
bindAuthPasswordLinks();
registerServiceWorker();
// The camera is released whenever the app is hidden, and comes back on the Check-in screen.
document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
        stopCheckInScreen();
        return;
    }
    // Phones pause timers in the background: refresh a token that ran out while the app was away.
    if (activeSession) ensureFreshSession().catch(() => {});
    if (currentView === "scan") startCheckInScreen(rerenderCheckIn);
});
// Supabase refused the session while the app was open (never a network error or a sleeping server).
setUnauthorizedHandler((reason = "session_rejected_in_use") => {
    recordSignIn({ reason, detail: lastSessionRejection().reason });
    clearSessionHint();
    clearAuthSession();
    activeSession = null;
    saveAuthNotice("Please sign in again.");
    window.location.reload();
});
/** Records why the app sent this device to Sign in: in Sentry, and on this device for #auth-check. */
function recordSignIn({ reason, detail = "", kept = readSessionHint()?.kept }) {
    reportSignInShown({ reason, detail, kept });
    saveLastSignIn({ reason, detail });
}

async function restoreSessionOnLoad() {
    // A reset link from the email opens the new-password form, not a saved session.
    if (startPasswordResetIfLinked()) return;
    const hint = readSessionHint();
    // Signed in on this device before: the app's screens straight away, from the saved note
    // (boot.js already painted the shell). The server checks the session in the background.
    let shellShown = false;
    if (hint) {
        try {
            showSavedShell(hint);
            shellShown = true;
        } catch (error) {
            console.error("Gymffeine could not draw the app before the session was back.", error);
            shellUserId = "";
        }
    }
    // Reopened while the saved access token is still good: signed in at once, with no refresh,
    // so no new refresh cookie has to be saved (a phone can lose that write when it closes the
    // app, and the spent cookie left behind would end the session). The first API requests
    // check it; a refused session then goes to Sign in with "Please sign in again."
    const saved = savedSession(hint);
    if (saved) {
        acceptSession(saved);
        return;
    }
    // No saved note: nothing to restore, so Sign in at once and no /api/auth/refresh call (the refresh
    // cookie is HttpOnly, so the page cannot tell whether one exists; every sign-in saves a note).
    if (!hint) {
        showAuthScreen(false, takeAuthNotice());
        return;
    }
    const notice = shellShown ? "" : takeAuthNotice();
    if (!shellShown) showAuthScreen(false, notice);
    try {
        // Keeps trying through a sleeping server or no network; only a rejected session gives up.
        const session = await restoreAuthSessionWithRetry();
        // Signed in with the form meanwhile: that session is the one in use.
        if (activeSession) return;
        if (session) {
            acceptSession(session);
            return;
        }
        const { code, reason } = lastSessionRejection();
        // No cookie and no note: simply not signed in here, nothing to record.
        if (hint || code !== "no_session") {
            recordSignIn({ reason: code === "no_session" ? "saved_session_missing" : "session_rejected_on_open", detail: reason, kept: hint?.kept });
        }
        clearSessionHint();
        shellUserId = "";
        showAuthScreen(false, notice || takeAuthNotice() || (hint ? "Please sign in again." : ""));
    } catch (error) {
        if (activeSession) return;
        // Not a refused session (those resolve to null), so the note is kept for the next open.
        recordSignIn({ reason: "restore_failed", kept: hint?.kept });
        shellUserId = "";
        showAuthScreen(false, error.message || "Your saved session could not be restored.");
    }
}

/** The app's screens from the saved note, before the session is back; data loads wait for it. */
function showSavedShell(hint) {
    startWorkspace(hint.userId);
    shellUserId = hint.userId;
    state.gym.name = hint.gym.name;
    state.gym.id = hint.gym.id;
    state.gym.isDemo = hint.gym.is_demo === true;
    state.gym.role = hint.gym.role || "owner";
    applyGymPreferences(hint.gym);
    document.querySelector("#auth-screen").hidden = true;
    document.querySelector("#app-shell").hidden = false;
    document.querySelector(".mobile-bottom-nav").hidden = false;
    render();
    endBoot();
}

restoreSessionOnLoad();
