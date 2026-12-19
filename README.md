# ZENO STORE — Full-Stack Firebase E-Commerce Platform

ប្រព័ន្ធលក់ទំនិញអនឡាញពេញលេញ (Physical & Digital Products) ប្រើប្រាស់ Firebase Authentication, Cloud Firestore, Firebase Storage, Cloud Functions (v2), និង Firebase Hosting ដោយគ្មានទិន្នន័យក្លែងក្លាយ ឬស្ថិតិ Hardcoded ក្នុងកំណែ Production ឡើយ។

## 1. រចនាសម្ព័ន្ធ Folder (Project Folder Structure)

```text
zeno-store/
├── firebase.json                 # កំណត់ Hosting, Firestore, Storage, Functions, Emulator
├── .firebaserc                    # កំណត់ Firebase Project ID
├── firestore.rules               # ច្បាប់សុវត្ថិភាព Firestore (Role-based access)
├── firestore.indexes.json        # Composite Indexes សម្រាប់ queries
├── storage.rules                 # ច្បាប់សុវត្ថិភាព Firebase Storage
├── functions/
│   ├── package.json
│   ├── index.js                  # Cloud Functions: createOrder, updateOrderStatus, refreshAnalytics
│   └── scripts/
│       └── set-admin.js          # ស្គ្រីបតែងតាំង Admin Role តាម Admin SDK
├── public/
│   ├── index.html                # គេហទំព័រអតិថិជន (Storefront)
│   ├── admin.html                # ផ្ទាំងគ្រប់គ្រង Admin (Protected Dashboard)
│   ├── css/
│   │   └── styles.css            # Light/Dark theme tokens និង Animations
│   └── js/
│       ├── firebase-config.js    # ភ្ជាប់ Firebase SDK v10 + Emulator support
│       ├── utils.js              # Helpers (formatMoney, escapeHtml, toast, CSV, theme)
│       ├── auth.js               # Login, Register, Logout, Admin claim check
│       ├── store.js              # Real-time storefront, Cart, Wishlist, Orders, Checkout
│       └── admin.js              # Admin CRUD, Storage upload, Chart.js, Financial Analytics
└── README.md
```

## 2. ការកំណត់ Firebase Configuration

1. បង្កើត Project ថ្មីនៅក្នុង [Firebase Console](https://console.firebase.google.com/)។
2. បើកដំណើរការសេវាកម្ម៖
   - **Authentication** → Email/Password Sign-in
   - **Cloud Firestore** → Production mode
   - **Firebase Storage**
   - **Cloud Functions** (ត្រូវការគម្រោង Blaze)
   - **Firebase Hosting**
3. ចុច Add Web App → ចម្លង `firebaseConfig` ទៅដាក់ក្នុង `public/js/firebase-config.js`។
4. ប្តូរ `YOUR_FIREBASE_PROJECT_ID` ក្នុង `.firebaserc` ទៅជា Project ID ពិតប្រាកដរបស់អ្នក។
5. **សំខាន់:** ហាមដាក់ Firebase Admin SDK Service Account Key ក្នុង `public/` ដាច់ខាត។

## 3. រចនាសម្ព័ន្ធ Database (Firestore Collections)

- `users/{uid}` — ព័ត៌មានអតិថិជន (`name`, `email`, `phone`, `address`, `city`, `role`, `status`, `totalSpent`, `completedOrders`, `createdAt`) — មិនរក្សា Password ឬ Token ឡើយ។
  - `users/{uid}/cart/{productId}` — កន្ត្រកទំនិញផ្ទាល់ខ្លួន
  - `users/{uid}/wishlist/{productId}` — បញ្ជីចូលចិត្ត
- `admin/{uid}` — បញ្ជីគណនី Admin (`uid`, `email`, `active`, `grantedAt`) កែប្រែបានតែតាម Admin SDK ប៉ុណ្ណោះ។
- `products/{productId}` — ទំនិញ (`name`, `sku`, `type`: `physical|digital`, `categoryId`, `categoryName`, `price`, `costPrice`, `stock`, `soldCount`, `enabled`, `description`, `specifications`, `images`, `createdAt`, `updatedAt`)។
- `categories/{categoryId}` — ប្រភេទទំនិញ (`name`, `slug`, `createdAt`)។
- `orders/{orderId}` — ការបញ្ជាទិញ (បង្កើត និងកែប្រែបានតែតាម Cloud Functions)។
- `payments/{paymentId}` — កំណត់ត្រាការទូទាត់ (server-only write)។
- `settings/public` — ការកំណត់ហាង (`storeName`, `currency`, `shippingFee`, `taxRate`)។
- `analytics/summary` — សរុបស្ថិតិហិរញ្ញវត្ថុ (`totalUsers`, `totalCustomers`, `totalProducts`, `totalOrders`, `pendingOrders`, `completedOrders`, `totalSales`, `totalRevenue`, `totalProductCosts`, `totalExpenses`, `grossProfit`, `pendingPayments`, `monthlyRevenue`, `dailyRevenue`)។

## 4. ការតែងតាំង Admin Account (Authorization)

1. ចុះឈ្មោះគណនីមួយតាមគេហទំព័រ ឬក្នុង Firebase Console Authentication។
2. ទាញយក Service Account Key ពី Project Settings → Service Accounts (រក្សាទុកក្រៅ Git/project)។
3. ដំឡើង dependencies និងដំណើរការស្គ្រីប៖

```bash
cd functions
npm install
export GOOGLE_APPLICATION_CREDENTIALS="/path/to/serviceAccountKey.json"
node scripts/set-admin.js admin@yourstore.com
```

4. Logout រួច Login ឡើងវិញនៅ `/admin.html` ដើម្បីទទួល Custom Claim `admin: true`។

## 5. ការ Deploy ទៅ Firebase Production

```bash
npm install -g firebase-tools
firebase login
firebase deploy --only firestore:rules,firestore:indexes,storage,functions,hosting
```

## 6. ការសាកល្បង (Testing with Firebase Local Emulator Suite)

```bash
cd functions && npm install && cd ..
firebase emulators:start
```

- Storefront (Emulator mode): `http://localhost:5000/?emulator=1`
- Admin Dashboard (Emulator mode): `http://localhost:5000/admin.html?emulator=1`
- Emulator UI: `http://localhost:4000`

### Checklist សម្រាប់ការធ្វើតេស្ត
1. បន្ថែម/កែ/លុបទំនិញក្នុង Admin Dashboard → ផ្ទៀងផ្ទាត់ថា Storefront អាប់ដេតភ្លាមៗដោយមិនបាច់ Refresh។
2. សាកល្បងចូល `/admin.html` ដោយគណនី Customer ធម្មតា → ត្រូវតែត្រូវបានបដិសេធ (`Access denied`)។
3. បង្កើត Order ពី Storefront → ផ្ទៀងផ្ទាត់ថា `createOrder` គណនាតម្លៃពី Firestore ពិត មិនជឿតម្លៃពី Client។
4. ប្តូរស្ថានភាព Order ទៅ `completed` និង Payment ទៅ `paid` → ផ្ទៀងផ្ទាត់ថា Revenue និង Profit កើនឡើងត្រឹមត្រូវ។
5. ប្តូរស្ថានភាព Order ទៅ `cancelled` → ផ្ទៀងផ្ទាត់ថា Stock ត្រូវបានសងត្រឡប់មកវិញស្វ័យប្រវត្តិ។

## 7. GitHub & Vercel (`lkhean8-max/zenogtr-topup`)

```bash
git init
git add .
git commit -m "Initial ZENO STORE upload"
git branch -M main
git remote add origin https://github.com/lkhean8-max/zenogtr-topup.git
git push -u origin main
```

បន្ទាប់មកចូល Vercel → Import `lkhean8-max/zenogtr-topup` → Framework Preset: `Other` → Deploy។
