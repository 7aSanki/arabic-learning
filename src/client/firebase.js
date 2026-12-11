// Firebase Authentication on the client. Loaded lazily, only on the sign-in screen.
// The web config below is public by design (it identifies the project; it grants no access).
// Firebase is used only to prove who the user is: its ID token is exchanged once for our
// own HttpOnly session cookie, and the client then signs out of Firebase.
import { initializeApp } from 'firebase/app';
import {
  initializeAuth, browserSessionPersistence, browserPopupRedirectResolver,
  GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult,
  createUserWithEmailAndPassword, signInWithEmailAndPassword, sendEmailVerification,
  sendPasswordResetEmail, signOut, updateProfile,
} from 'firebase/auth';

export const firebaseConfig = {
  apiKey: 'AIzaSyCZi1QzdKw4oZG2jRYnBK6X2sP45NvaZms',
  authDomain: 'arabiclearning-48ab0.firebaseapp.com',
  projectId: 'arabiclearning-48ab0',
  appId: '1:249019669439:web:29ae7186e89e76fd0f5f0a',
  messagingSenderId: '249019669439',
};

const app = initializeApp(firebaseConfig);
export const auth = initializeAuth(app, {
  persistence: browserSessionPersistence,
  popupRedirectResolver: browserPopupRedirectResolver,
});
auth.useDeviceLanguage();

const FRIENDLY = {
  'auth/invalid-credential': 'Email or password is incorrect.',
  'auth/wrong-password': 'Email or password is incorrect.',
  'auth/user-not-found': 'Email or password is incorrect.',
  'auth/email-already-in-use': 'An account with this email already exists. Sign in instead.',
  'auth/weak-password': 'Choose a password of at least 8 characters.',
  'auth/invalid-email': 'Enter a valid email address.',
  'auth/too-many-requests': 'Too many attempts. Please wait a few minutes.',
  'auth/popup-closed-by-user': 'The Google window was closed before signing in.',
  'auth/network-request-failed': 'No connection. Check your internet and try again.',
  'auth/unauthorized-domain': 'This site is not yet allowed in Firebase (Authorized domains).',
  'auth/operation-not-allowed': 'This sign-in method is not enabled yet.',
};
export const friendlyError = (e) => FRIENDLY[e?.code] || e?.message || 'Something went wrong.';

export async function googleSignIn() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    return (await signInWithPopup(auth, provider)).user;
  } catch (e) {
    if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') {
      await signInWithRedirect(auth, provider);
      return null; // page navigates away
    }
    throw e;
  }
}

export async function pendingRedirectUser() {
  const r = await getRedirectResult(auth).catch(() => null);
  return r?.user || auth.currentUser || null;
}

export async function emailSignUp(email, password, name) {
  if (password.length < 8) throw Object.assign(new Error(), { code: 'auth/weak-password' });
  const { user } = await createUserWithEmailAndPassword(auth, email, password);
  if (name) await updateProfile(user, { displayName: name });
  await sendEmailVerification(user, { url: location.origin + '/' });
  return user;
}

export async function emailSignIn(email, password) {
  return (await signInWithEmailAndPassword(auth, email, password)).user;
}

export const resendVerification = (user) => sendEmailVerification(user, { url: location.origin + '/' });
export const resetPassword = (email) => sendPasswordResetEmail(auth, email, { url: location.origin + '/' });
export const firebaseSignOut = () => signOut(auth);
