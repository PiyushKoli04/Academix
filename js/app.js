import { auth, isFirebaseConfigured } from "./firebase.js";
import {
  HUB_ORIGIN,
  beginLogin,
  confirmActiveSession,
  consumeSignedOutNotice,
  consumeSwitchAccountAction,
  getHubUserClaims,
  getLastAccount,
  guardProtectedPage,
  isSessionConfirmed,
  isSignOutInProgress,
  saveLastAccount,
  switchAccount,
} from "./auth-bridge.js";
import {
  ensureUserDocument,
  observeAuth,
  signOutUser,
  updateOwnProfile,
} from "./auth.js";
import {
  fetchAllSubjects,
  fetchBranches,
  fetchContributors,
  fetchSettings,
  fetchYears,
  invalidateCache,
  recordAdClick,
  recordAdImpression,
  subscribeSettings,
} from "./db.js";
import { avatarHTML, closeAllOverlays, escapeAttr, escapeHtml, icon, openSheet, setButtonLoading, skeletonPageHTML, toast } from "./ui.js";
import { openLegalSheet, renderPrivacy, renderTerms } from "./legal.js";
import {
  clearUserState,
  dismissInstallPrompt,
  ensureValidSelection,
  initTheme,
  isAdmin,
  isInstallDismissed,
  setSelection,
  state,
} from "./state.js";
import {
  consumeRedirectTarget,
  isDeepLinkHash,
  peekRedirectTarget,
  saveRedirectTarget,
} from "./services/redirect.js";
import { renderHome } from "./pages/home.js";
import { renderLibrary } from "./pages/library.js";
import { renderSubject } from "./pages/subject.js";
import { renderViewer } from "./pages/viewer.js";
import { renderBookmarks } from "./pages/bookmarks.js";
import { renderContribute } from "./pages/contribute.js";
import { renderProfile } from "./pages/profile.js";
import { renderAbout } from "./pages/about.js";
import { renderDashboard } from "./pages/admin/dashboard.js";
import { renderStructure } from "./pages/admin/structure.js";
import { renderDocuments } from "./pages/admin/documents.js";
import { renderContributions } from "./pages/admin/contributions.js";
import { renderContributors } from "./pages/admin/contributors.js";
import { renderAds } from "./pages/admin/ads.js";
import { renderUsers } from "./pages/admin/users.js";

const root = document.getElementById("app");
const authSequence = { value: 0 };
const routeState = { sequence: 0, cleanup: null };
let settingsUnsubscribe = null;
let activeOnboardingSheet = null;

function normalizeRedirectTarget(raw) {
  const value = String(raw || "").trim();
  if (!value) return "";
  if (value.startsWith("#/")) return value;
  if (value.startsWith("/#/")) return value.slice(1);
  if (value.startsWith("/notes/")) return `#${value}`;
  return "";
}

function captureRedirectTarget() {
  try {
    const queryRedirect = normalizeRedirectTarget(new URLSearchParams(location.search).get("redirect"));
    if (isDeepLinkHash(queryRedirect)) {
      saveRedirectTarget(queryRedirect);
      return;
    }
  } catch { }

  if (isDeepLinkHash(location.hash)) {
    saveRedirectTarget(location.hash);
    return;
  }

  if ((!location.hash || ["#/", "#/login", "#/auth"].includes(location.hash)) && !peekRedirectTarget() && document.referrer) {
    try {
      const ref = new URL(document.referrer);
      if (ref.origin === location.origin && ref.pathname.startsWith("/notes/") && ref.pathname !== "/notes/") {
        saveRedirectTarget(`#${ref.pathname}`);
      }
    } catch { }
  }
}

captureRedirectTarget();
if (location.hash === "#/install-app") {
  window.location.replace("./install-app/");
}
if ("launchQueue" in window) {
  window.launchQueue.setConsumer((launchParams) => {
    if (!launchParams?.targetURL) return;
    try {
      const target = new URL(launchParams.targetURL);
      if (target.hash && isDeepLinkHash(target.hash) && location.hash !== target.hash) {
        location.hash = target.hash;
      }
    } catch { }
  });
}
initTheme();
setupGlobalListeners();
registerServiceWorker();

if (!isFirebaseConfigured) {
  renderSetupScreen();
} else {
  bootstrap();
}

function isPublicEntryRoute(path) {
  const normalized = String(path || "/").replace(/\/+$/, "") || "/";
  return ["/", "/home", "/login", "/auth"].includes(normalized);
}

async function bootstrap() {
  captureRedirectTarget();
  if (consumeSwitchAccountAction()) {
    try {
      await beginLogin({ returnTo: "/#/home", prompt: "select_account" });
      return;
    } catch (error) {
      console.error(error);
      renderFatalError(error);
      return;
    }
  }
  const initialRoute = parseRoute();
  const shouldAutoRedirect = !isPublicEntryRoute(initialRoute.path);
  try {
    const initialUser = await guardProtectedPage({ redirect: shouldAutoRedirect });
    if (!initialUser && shouldAutoRedirect) return;
  } catch (error) {
    console.error(error);
    renderFatalError(error);
    return;
  }
  observeAuth((user) => {
    handleAuthState(user).catch((error) => {
      console.error(error);
      renderFatalError(error);
    });
  });
}

async function loadAuthenticatedSession(user, sequence, attempt = 0) {
  try {
    const profile = await ensureUserDocument(user);
    if (sequence !== authSequence.value) return null;
    if (!profile) throw new Error("Your Academix profile could not be loaded.");
    if (!profile.uid) profile.uid = user.uid;

    const results = await Promise.allSettled([
      fetchBranches(),
      fetchContributors(),
      fetchSettings(),
      fetchYears(),
    ]);
    if (sequence !== authSequence.value) return null;

    const [branchesResult, contributorsResult, settingsResult, yearsResult] = results;
    if (branchesResult.status === "rejected" || yearsResult.status === "rejected") {
      throw branchesResult.status === "rejected" ? branchesResult.reason : yearsResult.reason;
    }

    return {
      profile,
      branches: branchesResult.status === "fulfilled" ? branchesResult.value : [],
      contributors: contributorsResult.status === "fulfilled" ? contributorsResult.value : [],
      settings: settingsResult.status === "fulfilled" ? settingsResult.value : { adsEnabled: false, version: "1.0.0" },
      years: yearsResult.status === "fulfilled" ? yearsResult.value : [],
    };
  } catch (error) {
    const code = error?.code || "";
    const isTransientPermission = code === "permission-denied" || code === "unauthenticated";
    if (attempt < 2 && isTransientPermission && sequence === authSequence.value) {
      await user.getIdToken(true).catch(() => {});
      invalidateCache("branches");
      invalidateCache("years");
      await new Promise((resolve) => window.setTimeout(resolve, 350 * (attempt + 1)));
      if (sequence !== authSequence.value) return null;
      return loadAuthenticatedSession(user, sequence, attempt + 1);
    }
    throw error;
  }
}

async function handleAuthState(user) {
  const sequence = ++authSequence.value;
  routeState.sequence += 1;
  routeState.cleanup?.();
  routeState.cleanup = null;
  settingsUnsubscribe?.();
  settingsUnsubscribe = null;
  closeAllOverlays();

  if (!user) {
    captureRedirectTarget();
    clearUserState();
    state.authResolved = true;
    activeOnboardingSheet = null;
    const route = parseRoute();
    if (isPublicEntryRoute(route.path) || isSignOutInProgress()) {
      renderSignedOutLanding(root, { existingAccount: getLastAccount() });
      if (consumeSignedOutNotice()) {
        toast("You’ve been signed out of Academix.", { type: "info" });
      }
      return;
    }
    await beginLogin();
    return;
  }

  state.user = user;
  const hubClaims = getHubUserClaims();
  state.hubClaims = hubClaims;

  // On fresh visits to `/` with an existing session, ask whether to continue or switch accounts.
  const entryRoute = parseRoute();
  if (isPublicEntryRoute(entryRoute.path)
    && !isDeepLinkHash(location.hash)
    && !peekRedirectTarget()
    && !isSessionConfirmed(user.uid)) {
    const remembered = getLastAccount();
    const sameAccount = remembered && (!remembered.uid || remembered.uid === user.uid);
    const existingEmail = hubClaims?.email || user.email || (sameAccount ? remembered.email : "") || "";
    const existingName = hubClaims?.name || user.displayName || (sameAccount ? remembered.name : "") || existingEmail.split("@")[0] || "Student";
    const existingPhoto = hubClaims?.picture || user.photoURL || (sameAccount ? remembered.photoURL : "") || "";
    const existingAccount = {
      uid: user.uid,
      name: existingName,
      email: existingEmail,
      photoURL: existingPhoto,
      syntaxId: hubClaims?.syntaxId || (sameAccount ? remembered.syntaxId : "") || "",
    };
    state.authResolved = true;
    renderSignedOutLanding(root, { activeUser: user, existingAccount });
    return;
  }

  // Pre-fill UI shell immediately from cached id_token claims before Firestore finishes loading.
  const prefillRoute = parseRoute();
  if (prefillRoute.segments[0] !== "viewer") {
    const prefillEmail = hubClaims?.email || user.email || "";
    const prefillName = hubClaims?.name || user.displayName || prefillEmail.split("@")[0] || "Student";
    state.profile = {
      uid: user.uid,
      name: prefillName,
      email: prefillEmail,
      photoURL: hubClaims?.picture || user.photoURL || "",
      ...(hubClaims?.syntaxId ? { syntaxId: String(hubClaims.syntaxId) } : {}),
    };
    document.body.dataset.page = prefillRoute.segments[0] === "subject"
      ? "subject"
      : prefillRoute.path.startsWith("/admin")
        ? "admin"
        : "app";
    renderShell(activeNavFor(prefillRoute));
    const main = root.querySelector("#main-content");
    if (main) {
      main.innerHTML = `<div class="page">${skeletonPageHTML(prefillRoute.path.startsWith("/admin") ? "admin" : prefillRoute.segments[0] === "subject" ? "subject" : prefillRoute.path === "/library" ? "library" : "home")}</div>`;
    }
  }

  try {
    const loaded = await loadAuthenticatedSession(user, sequence);
    if (!loaded || sequence !== authSequence.value) return;

    const { profile, branches, contributors, settings, years } = loaded;
    if (profile.blocked) {
      renderAccountUnavailable("This account has been blocked by an administrator.");
      return;
    }
    state.profile = profile;
    state.authResolved = true;
    state.branches = branches;
    state.contributors = contributors;
    state.settings = settings;
    state.years = years;
    confirmActiveSession(user.uid);
    saveLastAccount({
      uid: user.uid,
      name: profile.name || hubClaims?.name || user.displayName || "",
      email: profile.email || hubClaims?.email || user.email || "",
      photoURL: profile.photoURL || hubClaims?.picture || user.photoURL || "",
      syntaxId: profile.syntaxId || hubClaims?.syntaxId || "",
    });

    ensureValidSelection();
    settingsUnsubscribe = subscribeSettings((nextSettings) => {
      const previous = state.settings;
      state.settings = nextSettings;
      if (previous?.adsEnabled && !nextSettings.adsEnabled) removeAllAds();
      if (nextSettings.adsEnabled) document.documentElement.dataset.ads = "on";
      else delete document.documentElement.dataset.ads;
    }, (error) => {
      console.warn("Settings listener stopped.", error);
    });

    const redirectTarget = consumeRedirectTarget();
    const targetHash = isDeepLinkHash(location.hash)
      ? location.hash
      : isDeepLinkHash(redirectTarget)
        ? redirectTarget
        : !location.hash || ["#/", "#/login", "#/auth"].includes(location.hash)
          ? "#/home"
          : location.hash;

    if (targetHash !== location.hash) {
      history.replaceState(null, "", targetHash);
    }
    await renderRoute();
    maybeShowInstallPrompt();
  } catch (error) {
    if (sequence !== authSequence.value) return;
    console.error(error);
    if (error?.code === "permission-denied") {
      renderAccountUnavailable("Your account is not available right now. It may be blocked, or Firestore rules may not be deployed.");
    } else {
      renderFatalError(error);
    }
  }
}

function parseRoute() {
  const raw = location.hash.replace(/^#/, "") || "/home";
  const [pathPart, queryPart = ""] = raw.split("?");
  const segments = pathPart.split("/").filter(Boolean);
  return {
    path: `/${segments.join("/")}`,
    segments,
    query: new URLSearchParams(queryPart),
  };
}

function pageForRoute(path) {
  if (path.startsWith("/admin")) {
    const sub = path.split("/")[2] || "dashboard";
    return {
      dashboard: renderDashboard,
      structure: renderStructure,
      documents: renderDocuments,
      contributions: renderContributions,
      contributors: renderContributors,
      ads: renderAds,
      users: renderUsers,
    }[sub] || null;
  }
  if (path === "/home" || path === "/") return renderHome;
  if (path === "/library") return renderLibrary;
  if (path === "/bookmarks") return renderBookmarks;
  if (path === "/profile") return renderProfile;
  if (path === "/contribute") return renderContribute;
  if (path === "/about") return renderAbout;
  if (path === "/terms") return renderTerms;
  if (path === "/privacy") return renderPrivacy;
  return null;
}

function activeNavFor(route) {
  if (route.path.startsWith("/admin")) return "admin";
  if (route.path === "/home" || route.path === "/") return "home";
  if (route.path === "/library" || route.path.startsWith("/subject") || route.path.startsWith("/viewer")) return "library";
  if (route.path === "/bookmarks") return "bookmarks";
  if (route.path === "/profile" || route.path === "/about" || route.path === "/contribute") return "profile";
  return "";
}

function safeDecodeSegment(segment) {
  try {
    return decodeURIComponent(segment || "");
  } catch {
    return String(segment || "");
  }
}

function toSeoSlug(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/&/g, "-and-")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-|-$/g, "");
}

async function resolveNotesDeepLink(segments) {
  if (segments[0] !== "notes") return null;
  if (segments.length === 1) return { hash: "#/library" };
  if (segments[1] === "branch" && segments[2]) {
    const branchSlug = toSeoSlug(safeDecodeSegment(segments[2]));
    const branch = state.branches.find((item) => {
      const primary = toSeoSlug(item.name);
      const shortSlug = toSeoSlug(item.shortName);
      return branchSlug === primary || branchSlug === shortSlug || (shortSlug && branchSlug.startsWith(`${primary}-`));
    });
    if (branch) {
      const year = state.years.find((item) => item.id === branch.yearId) || state.years.find((item) => item.id === state.selection?.yearId) || state.years[0];
      setSelection({
        branchId: branch.id,
        ...(year ? { yearId: year.id } : {}),
      });
    }
    return { hash: "#/library" };
  }

  const subjectSlug = toSeoSlug(safeDecodeSegment(segments[1]));
  const subjects = await fetchAllSubjects().catch(() => []);
  const match = subjects.find((item) => {
    const nameSlug = toSeoSlug(item.name);
    const codeSlug = toSeoSlug(item.code || item.id);
    const idSlug = toSeoSlug(item.id);
    return (
      subjectSlug === nameSlug ||
      subjectSlug === idSlug ||
      (codeSlug && subjectSlug === `${nameSlug}-${codeSlug}`) ||
      (idSlug && subjectSlug === `${nameSlug}-${idSlug}`)
    );
  }) || subjects.find((item) => {
    const nameSlug = toSeoSlug(item.name);
    return nameSlug && subjectSlug.startsWith(`${nameSlug}-`);
  });

  if (match) {
    return { hash: `#/subject/${encodeURIComponent(match.id)}`, subjectId: match.id };
  }
  return { hash: "#/library", notFoundMessage: "That subject slug changed. Showing the live library instead." };
}

function shouldEnforceStudySetup(path) {
  return !path.startsWith("/admin") && path !== "/terms" && path !== "/privacy";
}

async function renderRoute() {
  if (!auth?.currentUser) {
    captureRedirectTarget();
    await beginLogin();
    return;
  }
  if (!state.user || !state.profile || !state.authResolved) return;
  const sequence = ++routeState.sequence;
  routeState.cleanup?.();
  routeState.cleanup = null;
  closeAllOverlays();
  activeOnboardingSheet = null;

  let route = parseRoute();
  if (route.path === "/" || route.path === "/login") {
    history.replaceState(null, "", "#/home");
    route = parseRoute();
  }
  if (route.path === "/install-app") {
    window.location.replace("./install-app/");
    return;
  }

  if (route.path.startsWith("/admin") && !isAdmin()) {
    toast("Admin access is required for that page.", { type: "error" });
    history.replaceState(null, "", "#/home");
    route = parseRoute();
  }

  if (route.segments[0] === "viewer") {
    const docId = safeDecodeSegment(route.segments[1]);
    document.body.dataset.page = "viewer";
    root.innerHTML = "";
    try {
      const cleanup = await renderViewer(root, {
        ...route,
        docId,
        state,
        onAdSlot: (target) => trackAdImpressions(target),
      });
      if (sequence === routeState.sequence) {
        routeState.cleanup = combineCleanup(cleanup, trackAdImpressions(root));
        syncOfflineBanner();
        if (shouldEnforceStudySetup(route.path)) maybeShowOnboarding();
      }
    } catch (error) {
      console.error(error);
      if (sequence === routeState.sequence) {
        root.innerHTML = `<div class="page-container">${renderPageError(error, route.path)}</div>`;
        root.querySelector("[data-retry-route]")?.addEventListener("click", () => renderRoute());
      }
    }
    return;
  }

  if (route.segments[0] === "subject") {
    document.body.dataset.page = "subject";
  } else if (route.path.startsWith("/admin")) {
    document.body.dataset.page = "admin";
  } else {
    document.body.dataset.page = "app";
  }

  renderShell(activeNavFor(route));
  const main = root.querySelector("#main-content");
  if (!main) return;
  window.scrollTo({ top: 0, behavior: "auto" });
  main.innerHTML = `<div class="page">${skeletonPageHTML(route.path.startsWith("/admin") ? "admin" : route.segments[0] === "subject" ? "subject" : route.path === "/library" ? "library" : "home")}</div>`;

  const page = pageForRoute(route.path);
  try {
    if (route.segments[0] === "notes") {
      const resolved = await resolveNotesDeepLink(route.segments);
      if (sequence !== routeState.sequence) return;
      if (resolved?.hash) {
        if (resolved.notFoundMessage) toast(resolved.notFoundMessage, { type: "info" });
        history.replaceState(null, "", resolved.hash);
        await renderRoute();
        return;
      }
    }

    if (route.segments[0] === "subject") {
      const subjectId = safeDecodeSegment(route.segments[1]);
      const cleanup = await renderSubject(main, { ...route, subjectId, state });
      if (sequence === routeState.sequence) {
        routeState.cleanup = combineCleanup(cleanup, trackAdImpressions(main));
        syncOfflineBanner();
        if (shouldEnforceStudySetup(route.path)) maybeShowOnboarding();
      }
      return;
    }

    if (!page) {
      renderNotFound(main);
      syncOfflineBanner();
      if (shouldEnforceStudySetup(route.path)) maybeShowOnboarding();
      return;
    }

    const cleanup = await page(main, { ...route, state });
    if (sequence !== routeState.sequence) return;
    routeState.cleanup = combineCleanup(cleanup, trackAdImpressions(main));
    syncOfflineBanner();
    if (shouldEnforceStudySetup(route.path)) maybeShowOnboarding();
  } catch (error) {
    console.error(error);
    if (sequence !== routeState.sequence) return;
    main.innerHTML = `<div class="page">${renderPageError(error, route.path)}</div>`;
    main.querySelector("[data-retry-route]")?.addEventListener("click", () => renderRoute());
    syncOfflineBanner();
  }
}

function combineCleanup(...cleanups) {
  return () => {
    cleanups.forEach((cleanup) => {
      if (typeof cleanup === "function") cleanup();
    });
  };
}

function navItemHTML(item, active, mobile = false) {
  const isActive = active === item.id;
  const className = mobile ? "nav-item" : "sidebar__link";
  return `<a class="${className} ${isActive ? "is-active" : ""}" href="#/${item.id === "home" ? "home" : item.id}" ${isActive ? 'aria-current="page"' : ""} title="${escapeAttr(item.label)}" aria-label="${escapeAttr(item.label)}">
    <span class="${mobile ? "nav-item__icon" : "sidebar__link-icon"}">${icon(item.icon)}</span>
    <span class="${mobile ? "nav-item__label" : "sidebar__link-label"}">${escapeHtml(item.label)}</span>
  </a>`;
}

function renderShell(active) {
  const profile = state.profile || {};
  const admin = isAdmin();
  const existingShell = root.querySelector(".app-shell");
  const existingAdmin = Boolean(root.querySelector('.sidebar__link[href="#/admin"]'));

  if (existingShell && existingAdmin === admin) {
    root.querySelectorAll(".sidebar__link, .nav-item").forEach((link) => {
      const href = link.getAttribute("href") || "";
      const id = href.replace(/^#\//, "");
      const isActive = id === active;
      link.classList.toggle("is-active", isActive);
      if (isActive) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    const mini = root.querySelector(".sidebar__mini-profile");
    if (mini) {
      const name = mini.querySelector(".sidebar__mini-name");
      if (name) name.textContent = profile.name || "Student";
      const role = mini.querySelector(".sidebar__mini-role");
      if (role) role.textContent = admin ? "Administrator" : "Student";
      const avatar = mini.querySelector(".avatar");
      if (avatar) avatar.outerHTML = avatarHTML(profile, { size: "sm" });
    }
    return;
  }

  const navItems = [
    { id: "home", label: "Home", icon: "home" },
    { id: "library", label: "Library", icon: "library" },
    { id: "bookmarks", label: "Bookmarks", icon: "bookmark" },
    { id: "profile", label: "Profile", icon: "user" },
    ...(admin ? [{ id: "admin", label: "Admin", icon: "shield" }] : []),
  ];

  root.innerHTML = `
    <div class="app-shell">
      <div class="app-bg" aria-hidden="true"></div>
      <aside class="sidebar" aria-label="Primary navigation">
        <a class="sidebar__brand" href="#/home" aria-label="Academix home">
          <span class="brand-mark brand-mark--lime brand-mark--sm" aria-hidden="true">
            <img src="./icons/icon-192.png" alt="Academix" width="38" height="38" />
          </span>
          <span>
            <span class="sidebar__wordmark">Academix</span>
            <span class="sidebar__tagline">Your notes. One place.</span>
          </span>
        </a>
        <nav class="sidebar__nav">
          <span class="sidebar__label">Study</span>
          ${navItems.filter((item) => item.id !== "admin").map((item) => navItemHTML(item, active)).join("")}
          ${admin ? `<span class="sidebar__label">Manage</span>${navItemHTML(navItems.find((item) => item.id === "admin"), active)}` : ""}
        </nav>
        <div class="sidebar__footer">
          <a class="sidebar__mini-profile" href="#/profile">
            ${avatarHTML(profile, { size: "sm" })}
            <span class="sidebar__mini-copy">
              <span class="sidebar__mini-name">${escapeHtml(profile.name || "Student")}</span>
              <span class="sidebar__mini-role">${admin ? "Administrator" : "Student"}</span>
            </span>
            ${icon("chevron-right", "icon--sm")}
          </a>
        </div>
      </aside>
      <div class="app-main">
        <main id="main-content" class="page-container"></main>
      </div>
      <nav class="bottom-nav" aria-label="Primary navigation">
        ${navItems.map((item) => navItemHTML(item, active, true)).join("")}
      </nav>
    </div>
  `;
}

function renderSignedOutLanding(target, options = {}) {
  const activeUser = options.activeUser || null;
  const existingAccount = options.existingAccount || null;
  const hasExisting = Boolean(existingAccount && (existingAccount.name || existingAccount.email || existingAccount.uid));
  const accountName = existingAccount?.name || existingAccount?.email?.split("@")[0] || "Student";
  const accountEmail = existingAccount?.email || "";
  const firstName = String(accountName).trim().split(/\s+/)[0] || "";
  const continueLabel = firstName && firstName !== "Student"
    ? `Continue as ${firstName}`
    : "Continue with existing account";

  document.body.dataset.page = "auth";
  const hubHost = (() => {
    try {
      return new URL(HUB_ORIGIN).host;
    } catch {
      return "syntaxsyndicate.co.in";
    }
  })();

  target.innerHTML = `
    <main class="auth-screen">
      <div class="auth-shell">
        <section class="auth-intro" aria-labelledby="landing-heading">
          <div class="auth-brand">
            <span class="brand-mark brand-mark--lime brand-mark--sm" aria-hidden="true">
              <img src="./icons/icon-192.png" alt="Academix" width="38" height="38" />
            </span>
            <div>
              <p class="auth-brand__wordmark">Academix</p>
              <p class="auth-brand__tag">View-only notes library</p>
            </div>
          </div>
          <h1 class="auth-heading" id="landing-heading">
            <span class="light">Your Notes.</span>
            <span class="strong">One Place.</span>
          </h1>
          <p class="auth-sub">All your semester subjects, one clean main PDF, and the helping docs you actually need — sorted by year, semester, and branch.</p>
          <div class="auth-feature-row">
            <span class="auth-feature">${icon("book-open")} Module-wise notes</span>
            <span class="auth-feature">${icon("bookmark")} Save for later</span>
            <span class="auth-feature">${icon("shield-check")} View-only access</span>
          </div>
          <div class="auth-preview" aria-hidden="true">
            <div class="auth-preview__card">
              <span class="auth-preview__dot">${icon("book-open")}</span>
              <div style="flex:1"><div class="auth-preview__line" style="width:72%"></div><div class="auth-preview__line"></div></div>
            </div>
            <div class="auth-preview__card">
              <span class="auth-preview__dot">${icon("graduation-cap")}</span>
              <div style="flex:1"><div class="auth-preview__line" style="width:84%"></div><div class="auth-preview__line"></div></div>
            </div>
          </div>
        </section>

        <section class="auth-card" aria-label="Academix access">
          <div class="auth-card__top">
            <div>
              <h2 class="auth-card__title">${hasExisting ? '<span class="fw-regular">Welcome</span> <strong>back.</strong>' : '<span class="fw-regular">Ready to</span> <strong>study?</strong>'}</h2>
              <p class="auth-card__subtitle">${hasExisting
                ? "Continue with this existing account or select a new account on Syntax Syndicate."
                : "Sign in through the Syntax Syndicate hub to open your personalized library, bookmarks, and progress."}</p>
            </div>
            <span class="auth-card__badge">${icon("sparkles")}</span>
          </div>

          ${hasExisting ? `<div class="welcome-account">
            ${avatarHTML({ name: accountName, photoURL: existingAccount.photoURL || "" }, { size: "md" })}
            <div class="welcome-account__copy">
              <p class="welcome-account__name">${escapeHtml(accountName)}</p>
              ${accountEmail ? `<p class="welcome-account__email">${escapeHtml(accountEmail)}</p>` : ""}
            </div>
          </div>` : ""}

          <p class="auth-error" id="hub-auth-error" role="alert" hidden></p>

          <button class="hub-signin-btn" type="button" id="hub-signin-btn">
            ${icon("shield-check")}
            <span>${hasExisting ? escapeHtml(continueLabel) : "Sign in via Syntax Syndicate"}</span>
            ${icon("arrow-right", "icon--sm")}
          </button>

          ${hasExisting ? `<button class="hub-switch-btn" type="button" id="hub-switch-btn">
            ${icon("refresh-cw", "icon--sm")}
            <span>Select a new account</span>
          </button>` : ""}

          <div class="auth-divider">OR EXPLORE PUBLICLY</div>

          <div class="hub-secondary-actions">
            <a class="hub-secondary-btn" href="./notes/">
              ${icon("book-open", "icon--sm")}
              <span>Browse published notes catalog</span>
            </a>
            <a class="hub-secondary-btn" href="./install-app/">
              ${icon("download", "icon--sm")}
              <span>Install Academix app</span>
            </a>
          </div>

          <p class="hub-note">Accounts are managed centrally at <strong>${escapeHtml(hubHost)}</strong>. No passwords or accounts are created inside Academix.</p>

          <div class="hub-footer-links">
            <button type="button" class="hub-footer-link" id="landing-terms">Terms &amp; Conditions</button>
            <span aria-hidden="true">·</span>
            <button type="button" class="hub-footer-link" id="landing-privacy">Privacy Policy</button>
          </div>
        </section>
      </div>
    </main>
  `;

  const signInBtn = target.querySelector("#hub-signin-btn");
  const switchBtn = target.querySelector("#hub-switch-btn");
  const errorEl = target.querySelector("#hub-auth-error");

  const showLandingError = (error, fallback) => {
    if (errorEl) {
      errorEl.textContent = error?.message || fallback;
      errorEl.hidden = false;
    } else {
      toast(error?.message || fallback, { type: "error" });
    }
  };

  signInBtn?.addEventListener("click", async () => {
    if (errorEl) {
      errorEl.hidden = true;
      errorEl.textContent = "";
    }
    if (activeUser) {
      confirmActiveSession(activeUser.uid);
      setButtonLoading(signInBtn, true, "Opening your notes");
      try {
        await handleAuthState(activeUser);
      } catch (error) {
        setButtonLoading(signInBtn, false);
        showLandingError(error, "Could not open your session.");
      }
      return;
    }
    setButtonLoading(signInBtn, true, "Redirecting to hub");
    try {
      await beginLogin();
    } catch (error) {
      setButtonLoading(signInBtn, false);
      showLandingError(error, "Could not start Syntax Syndicate sign-in.");
    }
  });

  switchBtn?.addEventListener("click", async () => {
    if (errorEl) {
      errorEl.hidden = true;
      errorEl.textContent = "";
    }
    setButtonLoading(switchBtn, true, "Opening Syntax Syndicate");
    try {
      await switchAccount({ returnTo: "/#/home" });
    } catch (error) {
      setButtonLoading(switchBtn, false);
      showLandingError(error, "Could not switch accounts.");
    }
  });

  target.querySelector("#landing-terms")?.addEventListener("click", () => openLegalSheet("terms"));
  target.querySelector("#landing-privacy")?.addEventListener("click", () => openLegalSheet("privacy"));
}

function renderSetupScreen() {
  document.body.dataset.page = "auth";
  root.innerHTML = `
    <main class="setup-screen">
      <section class="setup-card">
        <span class="brand-mark brand-mark--lime" aria-hidden="true" style="width:76px;height:76px;border-radius:20px;">
          <img src="./icons/logo.png" alt="Academix" width="76" height="76" />
        </span>
        <h1><span class="fw-light">One quick</span> <strong>setup.</strong></h1>
        <p>Academix is ready, but it needs your Firebase project details before students can sign in. Open <strong>firebase.config.js</strong> and paste the web app config from the Firebase console.</p>
        <div class="setup-steps">
          <div class="setup-step"><span class="setup-step__n">1</span><span>Create a Firebase project and configure central hub custom-token authentication.</span></div>
          <div class="setup-step"><span class="setup-step__n">2</span><span>Create a Firestore database and deploy the included rules and indexes.</span></div>
          <div class="setup-step"><span class="setup-step__n">3</span><span>Paste the config values and reload. README.md walks through every step.</span></div>
        </div>
        <pre class="setup-code">export const firebaseConfig = {
  apiKey: "…",
  authDomain: "your-project.firebaseapp.com",
  projectId: "your-project",
  appId: "…"
};</pre>
      </section>
    </main>
  `;
}

function renderAccountUnavailable(message) {
  state.blocked = true;
  document.body.dataset.page = "auth";
  root.innerHTML = `
    <main class="blocked-screen">
      <section class="blocked-card">
        <div class="blocked-card__icon">${icon("shield")}</div>
        <h1>Account unavailable</h1>
        <p>${escapeHtml(message)} If you think this is a mistake, contact your Academix administrator.</p>
        <div class="blocked-card__actions">
          <button class="btn btn--primary" type="button" id="blocked-reload">${icon("refresh-cw", "icon--xs")} Reload</button>
          <button class="btn btn--white" type="button" id="blocked-signout">Sign out</button>
          <a class="btn btn--white" href="mailto:${escapeHtml(state.settings?.contactEmail || "")}">Contact administrator</a>
        </div>
      </section>
    </main>
  `;
  root.querySelector("#blocked-reload")?.addEventListener("click", () => window.location.reload());
  root.querySelector("#blocked-signout")?.addEventListener("click", () => signOutUser());
}

function renderFatalError(error) {
  document.body.dataset.page = "auth";
  root.innerHTML = `
    <main class="verify-screen">
      <section class="verify-card">
        <div class="verify-card__icon" style="background:var(--red-soft);color:var(--red)">${icon("alert-circle")}</div>
        <h1 class="verify-card__title"><span class="fw-light">Couldn’t</span> <strong>load Academix.</strong></h1>
        <p class="verify-card__text">${escapeHtml(error?.message || "Something went wrong while loading your library.")}</p>
        <div class="verify-card__actions">
          <button class="btn btn--primary btn--block" type="button" id="fatal-retry">Try again</button>
          <button class="btn btn--white btn--block" type="button" id="fatal-signout">Sign out</button>
        </div>
      </section>
    </main>
  `;
  root.querySelector("#fatal-retry")?.addEventListener("click", () => window.location.reload());
  root.querySelector("#fatal-signout")?.addEventListener("click", () => signOutUser());
}

function renderPageError(error, path) {
  const permission = error?.code === "permission-denied";
  return `<div class="page--compact">
    <div class="error-state">
      <div class="error-state__icon">${icon(permission ? "shield" : "alert-circle")}</div>
      <h1 class="error-state__title">${permission ? "Access denied" : "This page didn’t load"}</h1>
      <p class="error-state__text">${escapeHtml(permission ? "You don’t have permission to view this content." : error?.message || "A network or data problem interrupted the page.")}</p>
      <div class="error-state__actions">
        <button class="btn btn--primary btn--sm" type="button" data-retry-route>Retry</button>
        <a class="btn btn--white btn--sm" href="#/home">Go home</a>
      </div>
    </div>
  </div>`;
}

function renderNotFound(main) {
  main.innerHTML = `<div class="page page--compact">
    <div class="error-state">
      <div class="error-state__icon">${icon("search")}</div>
      <h1 class="error-state__title">Page not found</h1>
      <p class="error-state__text">That link doesn’t lead anywhere in Academix. Head back to your notes.</p>
      <div class="error-state__actions"><a class="btn btn--primary btn--sm" href="#/home">Go home</a></div>
    </div>
  </div>`;
}

function hasCompletedStudySetup(profile) {
  if (!profile) return false;
  const yearId = String(profile.yearId || "").trim();
  const branchId = String(profile.branchId || "").trim();
  if (!yearId || !branchId || profile.termsAccepted !== true) return false;
  if (state.years.length && !state.years.some((year) => year.id === yearId)) return false;
  if (state.branches.length && !state.branches.some((branch) => branch.id === branchId)) return false;
  return true;
}

function isOnboardingOpen() {
  return Boolean(activeOnboardingSheet?.element?.isConnected);
}

function maybeShowOnboarding() {
  const profile = state.profile;
  if (!state.user || !profile || isOnboardingOpen()) return null;
  if (hasCompletedStudySetup(profile)) return null;
  if (!state.years.length || !state.branches.length) return null;

  let selectedYear = state.years.find((year) => year.id === profile.yearId)?.id || "";
  let selectedBranch = state.branches.find((branch) => branch.id === profile.branchId)?.id || "";
  let acceptedTerms = profile.termsAccepted === true;

  const sheet = openSheet({
    title: "Make Academix yours",
    subtitle: "Confirm your study setup and accept the terms to get started.",
    closeOnBackdrop: false,
    closeLabel: "Cancel",
    closeButtonClass: "",
    onClose() {
      if (activeOnboardingSheet === sheet) activeOnboardingSheet = null;
    },
    content: `<div class="onboarding-intro">
        <h3 class="onboarding-intro__title"><span class="fw-light">Welcome to</span> <strong>Academix.</strong></h3>
        <p class="onboarding-intro__text">Choose your current year and branch, and accept the terms to continue. You can change your year and branch anytime in Profile.</p>
      </div>
      <div class="onboarding-section">
        <span class="filter-group__label">Your year</span>
        <div class="onboarding-options">
          ${state.years.map((year) => `<button class="onboarding-option ${year.id === selectedYear ? "is-selected" : ""}" type="button" data-onboard-year="${escapeHtml(year.id)}">
            <span class="onboarding-option__name">${escapeHtml(year.name)}</span>
            <span class="onboarding-option__meta">${Array.isArray(year.semesters) ? `${year.semesters.length} semesters` : "Year"}</span>
          </button>`).join("")}
        </div>
      </div>
      <div class="onboarding-section">
        <span class="filter-group__label">Your branch</span>
        <div class="onboarding-branch-grid">
          ${state.branches.map((branch) => `<button class="onboarding-option ${branch.id === selectedBranch ? "is-selected" : ""}" type="button" data-onboard-branch="${escapeHtml(branch.id)}">
            <span class="onboarding-option__name">${escapeHtml(branch.shortName || branch.name)}</span>
            <span class="onboarding-option__meta">${escapeHtml(branch.name)}</span>
          </button>`).join("")}
        </div>
      </div>
      <div class="onboarding-legal">
        <label class="checkbox" for="onboard-terms-agree">
          <input type="checkbox" id="onboard-terms-agree" data-onboard-terms ${acceptedTerms ? "checked" : ""} />
          <span>I have read and agree to the <button type="button" class="btn-link" data-open-terms>Terms & Conditions</button> and <button type="button" class="btn-link" data-open-privacy>Privacy Policy</button>.</span>
        </label>
      </div>`,
    footer: `<button class="btn btn--primary" type="button" data-onboard-save ${!selectedYear || !selectedBranch || !acceptedTerms ? "disabled" : ""}>Start studying</button>`,
    onMount(sheetElement, close) {
      const saveButton = sheetElement.querySelector("[data-onboard-save]");
      const termsCheckbox = sheetElement.querySelector("[data-onboard-terms]");
      const sync = () => {
        acceptedTerms = Boolean(termsCheckbox?.checked);
        if (saveButton) saveButton.disabled = !selectedYear || !selectedBranch || !acceptedTerms;
      };
      termsCheckbox?.addEventListener("change", sync);

      sheetElement.querySelectorAll("[data-open-terms]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.preventDefault();
          openLegalSheet("terms");
        });
      });
      sheetElement.querySelectorAll("[data-open-privacy]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.preventDefault();
          openLegalSheet("privacy");
        });
      });

      sheetElement.querySelectorAll("[data-onboard-year]").forEach((button) => {
        button.addEventListener("click", () => {
          selectedYear = button.dataset.onboardYear;
          sheetElement.querySelectorAll("[data-onboard-year]").forEach((item) => item.classList.toggle("is-selected", item === button));
          sync();
        });
      });
      sheetElement.querySelectorAll("[data-onboard-branch]").forEach((button) => {
        button.addEventListener("click", () => {
          selectedBranch = button.dataset.onboardBranch;
          sheetElement.querySelectorAll("[data-onboard-branch]").forEach((item) => item.classList.toggle("is-selected", item === button));
          sync();
        });
      });
      saveButton?.addEventListener("click", async () => {
        if (!selectedYear || !selectedBranch || (termsCheckbox && !termsCheckbox.checked)) return;
        setButtonLoading(saveButton, true, "Saving your setup");
        try {
          const uid = state.profile?.uid || state.user?.uid;
          const now = new Date().toISOString();
          try {
            if (uid) localStorage.setItem(`academix_terms_${uid}`, "true");
          } catch { }
          await updateOwnProfile(uid, {
            yearId: selectedYear,
            branchId: selectedBranch,
            termsAccepted: true,
            termsAcceptedAt: now,
          });
          const year = state.years.find((item) => item.id === selectedYear);
          const semester = Array.isArray(year?.semesters) && year.semesters.length ? Math.min(...year.semesters) : 1;
          setSelection({ yearId: selectedYear, semester, branchId: selectedBranch });
          state.profile = {
            ...state.profile,
            uid: uid || state.profile?.uid,
            yearId: selectedYear,
            branchId: selectedBranch,
            termsAccepted: true,
            termsAcceptedAt: now,
          };
          activeOnboardingSheet = null;
          close();
          toast("Your study setup is ready. Welcome to Academix!", { type: "success" });
          const currentPath = parseRoute().path;
          if (currentPath === "/home" || currentPath === "/" || currentPath === "/library" || currentPath === "/profile") {
            renderRoute();
          }
        } catch (error) {
          setButtonLoading(saveButton, false);
          toast(error?.message || "Your preferences could not be saved.", { type: "error" });
        }
      });
    },
  });
  activeOnboardingSheet = sheet;
  return sheet;
}

function maybeShowInstallPrompt() {
  if (!state.deferredInstallPrompt || state.installPromptShown || isInstallDismissed()) return;
  state.installPromptShown = true;
  window.setTimeout(() => {
    toast("Keep Academix one tap away. Install it on your home screen.", {
      type: "info",
      actionLabel: "Install",
      duration: 8000,
      onAction: promptInstall,
    });
  }, 1600);
}

async function promptInstall() {
  if (state.deferredInstallPrompt) {
    state.deferredInstallPrompt.prompt();
    const choice = await state.deferredInstallPrompt.userChoice.catch(() => ({ outcome: "dismissed" }));
    state.deferredInstallPrompt = null;
    if (choice.outcome === "accepted") {
      toast("Academix is being installed.", { type: "success" });
    } else {
      dismissInstallPrompt();
    }
    return;
  }
  toast("Use your browser menu and choose “Add to Home Screen”.", { type: "info", duration: 5000 });
}

function setupGlobalListeners() {
  // Safety: if #app ever gets stuck with inert=true (e.g. from a race
  // between sheet close timeouts and navigation), clear it on any
  // pointer-down so the sidebar is never permanently dead.
  window.addEventListener("pointerdown", () => {
    const app = document.getElementById("app");
    const overlayRoot = document.getElementById("overlay-root");
    // If nothing is in overlay-root, there's no open sheet/dialog,
    // so #app should not be inert.
    if (app && app.inert && (!overlayRoot || !overlayRoot.children.length)) {
      app.inert = false;
      document.body.classList.remove("no-scroll");
    }
  }, true);

  window.addEventListener("hashchange", () => {
    if (state.user && state.authResolved) {
      renderRoute();
      return;
    }
    captureRedirectTarget();
    const route = parseRoute();
    if (!isPublicEntryRoute(route.path) && !isSignOutInProgress()) {
      beginLogin().catch((error) => {
        console.error(error);
        toast(error?.message || "Could not redirect to Syntax Syndicate.", { type: "error" });
      });
    } else if (state.authResolved && !state.user) {
      renderSignedOutLanding(root);
    }
  });

  document.addEventListener("click", (event) => {
    const link = event.target.closest("a[href^='#/']");
    if (!link) return;
    const href = link.getAttribute("href") || "";
    if (!href.startsWith("#/")) return;

    closeAllOverlays();
    if (location.hash === href) {
      event.preventDefault();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  });

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.deferredInstallPrompt = event;
    maybeShowInstallPrompt();
  });

  window.addEventListener("appinstalled", () => {
    state.deferredInstallPrompt = null;
    toast("Academix was added to your home screen.", { type: "success" });
  });

  window.addEventListener("profile-updated", () => {
    if (location.hash === "#/profile") renderRoute();
  });

  document.addEventListener("click", (event) => {
    const link = event.target.closest('a[href="#/home"], a[href="#/"]');
    if (link && (location.hash === "#/home" || location.hash === "#/" || !location.hash)) {
      const homeInput = document.getElementById("home-search-input");
      const homeResults = document.getElementById("home-search-results");
      const homeClear = document.getElementById("home-search-clear");
      if (homeInput && (homeInput.value || (homeResults && !homeResults.hidden))) {
        homeInput.value = "";
        if (homeResults) {
          homeResults.hidden = true;
          homeResults.innerHTML = "";
        }
        if (homeClear) homeClear.hidden = true;
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  });

  window.addEventListener("online", () => {
    syncOfflineBanner();
    toast("You’re back online. Academix is syncing.", { type: "success" });
  });

  window.addEventListener("offline", () => {
    syncOfflineBanner();
    toast("You’re offline. Cached notes remain available.", { type: "info" });
  });

  document.addEventListener("load", (event) => {
    const image = event.target;
    if (image instanceof HTMLImageElement && image.matches("[data-avatar-img]")) {
      const fallback = image.previousElementSibling;
      if (fallback && fallback.classList.contains("avatar__fallback")) {
        fallback.style.opacity = "0";
      }
    }
  }, true);

  document.addEventListener("error", (event) => {
    const image = event.target;
    if (image instanceof HTMLImageElement && image.matches("[data-avatar-img]")) {
      image.classList.add("is-broken");
      image.style.display = "none";
      const fallback = image.previousElementSibling;
      if (fallback && fallback.classList.contains("avatar__fallback")) {
        fallback.style.opacity = "1";
      }
    }
  }, true);

  document.addEventListener("click", (event) => {
    const dismiss = event.target.closest("[data-ad-dismiss]");
    if (dismiss) {
      event.preventDefault();
      dismiss.closest(".ad-slot")?.remove();
      return;
    }
    const adLink = event.target.closest("[data-ad-click]");
    if (adLink) {
      const adId = adLink.dataset.adClick;
      if (adId) recordAdClick(adId);
    }
  });

  window.addEventListener("unhandledrejection", (event) => {
    if (!navigator.onLine) return;
    if (event.reason?.code === "permission-denied") return;
    console.warn("Unhandled application promise", event.reason);
  });
}

function syncOfflineBanner() {
  const main = document.getElementById("main-content");
  if (!main) return;
  const existing = document.getElementById("offline-banner");
  if (navigator.onLine) {
    existing?.remove();
    return;
  }
  if (existing) return;
  const banner = document.createElement("div");
  banner.id = "offline-banner";
  banner.className = "offline-banner";
  banner.setAttribute("role", "status");
  banner.innerHTML = `${icon("wifi-off")}<span>You’re offline. Showing what’s available on this device.</span>`;
  main.prepend(banner);
}

function removeAllAds() {
  document.querySelectorAll(".js-ad-slot, .ad-slot").forEach((slot) => slot.remove());
}

function trackAdImpressions(target) {
  if (!target) return () => { };
  const slots = [...target.querySelectorAll(".js-ad-slot[data-ad-id]")];
  if (!slots.length) return () => { };
  const seen = new Set();
  const track = (slot) => {
    const adId = slot.dataset.adId;
    if (!adId || seen.has(adId)) return;
    seen.add(adId);
    const key = `Academix:ad-impression:${adId}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch {
      // Session storage may be disabled; still count once per rendered slot.
    }
    recordAdImpression(adId);
  };

  if (!("IntersectionObserver" in window)) {
    slots.forEach(track);
    return () => { };
  }
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        track(entry.target);
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.45 });
  slots.forEach((slot) => observer.observe(slot));
  return () => observer.disconnect();
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  if (location.protocol !== "https:" && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch((error) => {
      console.warn("Service worker registration failed.", error);
    });
  });
}
