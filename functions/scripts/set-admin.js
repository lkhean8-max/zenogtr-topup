/**
 * Run this script locally using a Service Account key to grant Admin privileges.
 * Usage:
 *   export GOOGLE_APPLICATION_CREDENTIALS="/path/to/serviceAccountKey.json"
 *   node scripts/set-admin.js admin@example.com
 *
 * NEVER commit serviceAccountKey.json to Git or frontend code!
 */
const admin = require("firebase-admin");

const email = process.argv[2];
if (!email) {
  console.error("Usage: node scripts/set-admin.js <admin-email>");
  process.exit(1);
}

admin.initializeApp();

(async () => {
  const user = await admin.auth().getUserByEmail(email);
  await admin.auth().setCustomUserClaims(user.uid, { admin: true });

  await admin.firestore().collection("admin").doc(user.uid).set(
    {
      uid: user.uid,
      email: user.email,
      active: true,
      grantedAt: admin.firestore.FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await admin.firestore().collection("users").doc(user.uid).set(
    {
      uid: user.uid,
      email: user.email,
      name: user.displayName || "Administrator",
      role: "admin",
      status: "active",
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  console.log(`SUCCESS: Granted admin role to ${email} (uid: ${user.uid})`);
  process.exit(0);
})().catch((err) => {
  console.error("Failed to set admin:", err);
  process.exit(1);
});
