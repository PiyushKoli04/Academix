import { auth, db } from "./firebase.js";
import {
  onAuthStateChanged,
  updateProfile,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { clearUserState, state } from "./state.js";
import { getHubUserClaims, signOutFromBridge } from "./auth-bridge.js";

function userRef(uid) {
  return doc(db, "users", uid);
}

export function observeAuth(callback) {
  return onAuthStateChanged(auth, callback);
}

const pendingUserDocs = new Map();

function isTransientAuthPermissionError(error) {
  const code = error?.code || "";
  return code === "permission-denied" || code === "unauthenticated";
}

async function resolveOrCreateUserDocument(user, attempt = 0) {
  const ref = userRef(user.uid);
  const claims = getHubUserClaims() || state.hubClaims || {};

  try {
    const snapshot = await getDoc(ref);
    if (!snapshot.exists()) {
      const resolvedEmail = user.email || claims.email || "";
      const resolvedName = user.displayName || claims.name || resolvedEmail.split("@")[0] || "Student";
      const resolvedPhoto = user.photoURL || claims.picture || "";
      const payload = {
        name: resolvedName,
        email: resolvedEmail,
        photoURL: resolvedPhoto,
        ...(claims.syntaxId ? { syntaxId: String(claims.syntaxId) } : {}),
        role: "user",
        blocked: false,
        branchId: "",
        yearId: "",
        bookmarks: [],
        recentlyViewed: [],
        completedModules: {},
        createdAt: serverTimestamp(),
        lastLogin: serverTimestamp(),
      };
      try {
        await setDoc(ref, payload);
        if (resolvedName && !user.displayName && auth?.currentUser?.uid === user.uid) {
          updateProfile(auth.currentUser, { displayName: resolvedName }).catch(() => { });
        }
        return { uid: user.uid, ...payload, createdAt: new Date(), lastLogin: new Date() };
      } catch (writeError) {
        if (writeError?.code === "already-exists") {
          const retry = await getDoc(ref);
          return retry.exists()
            ? {
                uid: user.uid,
                ...(claims.syntaxId ? { syntaxId: String(claims.syntaxId) } : {}),
                ...retry.data(),
              }
            : null;
        }
        throw writeError;
      }
    }

    const data = snapshot.data() || {};
    const resolvedName = data.name || user.displayName || claims.name || claims.email?.split("@")[0] || "Student";
    const resolvedEmail = data.email || user.email || claims.email || "";
    const resolvedPhoto = data.photoURL || user.photoURL || claims.picture || "";

    const presencePatch = { lastLogin: serverTimestamp() };
    if (!data.name && resolvedName && resolvedName !== "Student") presencePatch.name = resolvedName;
    if (!data.email && resolvedEmail) presencePatch.email = resolvedEmail;
    if (!data.photoURL && resolvedPhoto) presencePatch.photoURL = resolvedPhoto;

    updateDoc(ref, presencePatch).catch(() => {
      // Non-critical presence update; do not block app entry.
    });

    if (resolvedName && !user.displayName && auth?.currentUser?.uid === user.uid) {
      updateProfile(auth.currentUser, { displayName: resolvedName }).catch(() => { });
    }

    return {
      uid: user.uid,
      ...(claims.syntaxId ? { syntaxId: String(claims.syntaxId) } : {}),
      ...data,
      name: resolvedName,
      email: resolvedEmail,
      photoURL: resolvedPhoto,
    };
  } catch (error) {
    if (attempt < 2 && isTransientAuthPermissionError(error) && auth?.currentUser?.uid === user.uid) {
      await user.getIdToken(true).catch(() => { });
      await new Promise((resolve) => window.setTimeout(resolve, 350 * (attempt + 1)));
      return resolveOrCreateUserDocument(user, attempt + 1);
    }
    throw error;
  }
}

export async function ensureUserDocument(user) {
  if (!user?.uid) return null;
  const existing = pendingUserDocs.get(user.uid);
  if (existing) return existing;
  const task = resolveOrCreateUserDocument(user).finally(() => {
    if (pendingUserDocs.get(user.uid) === task) {
      pendingUserDocs.delete(user.uid);
    }
  });
  pendingUserDocs.set(user.uid, task);
  return task;
}

export async function refreshCurrentUser() {
  if (!auth?.currentUser) return null;
  await auth.currentUser.reload();
  return auth.currentUser;
}

export async function signOutUser(options = {}) {
  clearUserState();
  await signOutFromBridge(options);
}

export async function updateOwnProfile(uid, patch) {
  const userId = uid || auth?.currentUser?.uid || state.user?.uid || state.profile?.uid;
  if (!userId) throw new Error("You must be signed in to update your profile.");
  const allowed = {};
  if (typeof patch.name === "string") allowed.name = patch.name.trim().slice(0, 100);
  if (typeof patch.photoURL === "string") allowed.photoURL = patch.photoURL.trim().slice(0, 2048);
  if (typeof patch.branchId === "string") allowed.branchId = patch.branchId.slice(0, 100);
  if (typeof patch.yearId === "string") allowed.yearId = patch.yearId.slice(0, 100);
  if (typeof patch.termsAccepted === "boolean") allowed.termsAccepted = patch.termsAccepted;
  if (typeof patch.termsAcceptedAt === "string") allowed.termsAcceptedAt = patch.termsAcceptedAt;
  if (typeof patch.contributorName === "string") allowed.contributorName = patch.contributorName.trim().slice(0, 100);
  if (typeof patch.contributorLink === "string") allowed.contributorLink = patch.contributorLink.trim().slice(0, 2048);
  if (!Object.keys(allowed).length) return;
  await updateDoc(userRef(userId), allowed);
  if (auth?.currentUser && allowed.name) {
    updateProfile(auth.currentUser, { displayName: allowed.name }).catch(() => { });
  }
}
