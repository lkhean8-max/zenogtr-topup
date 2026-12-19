/**
 * Firebase Authentication & role-verification helpers for ZENO STORE
 */
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { auth, db } from "./firebase-config.js?v=2";

export async function registerCustomer({ name, email, password, phone = "" }) {
  if (!name?.trim() || !email?.trim() || !password || password.length < 6) {
    throw new Error("Please enter a valid name, email, and password (6+ characters).");
  }
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  await updateProfile(cred.user, { displayName: name.trim() });

  await setDoc(doc(db, "users", cred.user.uid), {
    uid: cred.user.uid,
    name: name.trim(),
    email: email.trim().toLowerCase(),
    phone: phone.trim(),
    role: "customer",
    status: "active",
    address: "",
    city: "",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return cred.user;
}

export async function loginUser(email, password) {
  if (!email?.trim() || !password) {
    throw new Error("Email and password are required.");
  }
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  return cred.user;
}

export async function logoutUser() {
  await signOut(auth);
}

export async function verifyIsAdmin(user) {
  if (!user) return false;
  try {
    const tokenResult = await user.getIdTokenResult(true);
    if (tokenResult.claims.admin === true) return true;
  } catch (_) {}

  try {
    const adminDoc = await getDoc(doc(db, "admin", user.uid));
    return adminDoc.exists() && adminDoc.data().active === true;
  } catch (_) {
    return false;
  }
}

export async function getUserProfile(uid) {
  const snap = await getDoc(doc(db, "users", uid));
  return snap.exists() ? snap.data() : null;
}

export function watchAuth(callback) {
  return onAuthStateChanged(auth, callback);
}
