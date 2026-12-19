import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, connectAuthEmulator } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore, connectFirestoreEmulator } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { getStorage, connectStorageEmulator } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-storage.js";
import { getFunctions, connectFunctionsEmulator } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-functions.js";

const firebaseConfig = {
  apiKey: "AIzaSyB30myLHP0yaJStFQuSes74-oe3XJTuVeU",
  authDomain: "zenoweb-55e0a.firebaseapp.com",
  projectId: "zenoweb-55e0a",
  storageBucket: "zenoweb-55e0a.firebasestorage.app",
  messagingSenderId: "1095184841384",
  appId: "1:1095184841384:web:cf75bb2c15666b01d1e09d",
  measurementId: "G-J7R6NLV3L5"
};

export const isFirebaseConfigured = true;
export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);
export const functions = getFunctions(app);

const params = new URLSearchParams(window.location.search);
if ((location.hostname === "localhost" || location.hostname === "127.0.0.1") && params.get("emulator") === "1") {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
  connectStorageEmulator(storage, "127.0.0.1", 9199);
  connectFunctionsEmulator(functions, "127.0.0.1", 5001);
}
