# Firebase setup for GMatrixMint

This guide configures the Firebase services used by the web app: Google Authentication, Cloud Firestore, Cloud Storage and Firebase Hosting. The Firebase CLI configuration and security rules are already in this repository.

## 1. Create a Firebase project and web app

1. Open the [Firebase Console](https://console.firebase.google.com/) and create a project, or select a Google Cloud project you are allowed to use.
2. In **Project settings → General → Your apps**, add a **Web app** and copy its Firebase configuration values.
3. Keep the Firebase project ID handy. Select the Firestore and Storage locations carefully; locations can be difficult or impossible to change after resources are created.

The web app configuration is embedded in the frontend build, so it is not a place for private credentials. Firebase API keys identify the project; access is controlled by Authentication and the deployed security rules. Never put Gemini keys, service-account keys or other server secrets in a `VITE_` variable.

## 2. Configure local web-app settings

From the project root, copy the example and fill in the values from the Firebase web app configuration:

```bash
cp .env.example .env.local
```

Set these variables in `.env.local`:

```dotenv
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your-project-id
VITE_FIREBASE_STORAGE_BUCKET=your-project.firebasestorage.app
VITE_FIREBASE_MESSAGING_SENDER_ID=...
VITE_FIREBASE_APP_ID=...
VITE_BACKEND_URL=
```

Use the exact Storage bucket name shown in the console. New default buckets commonly end in `.firebasestorage.app`; older buckets may end in `.appspot.com`. `.env.local` is ignored by Git. Restart Vite after changing it.

## 3. Enable Google sign-in

1. In Firebase Console, open **Authentication → Sign-in method**.
2. Enable **Google** and choose a support email.
3. Under **Authentication → Settings → Authorized domains**, ensure your local and deployed web-app domains are listed. Add your production domain if it is missing.

The app uses Firebase's Google sign-in popup.

## 4. Create the Firestore database

1. Open **Firestore Database** in the Firebase Console and create the default database.
2. Choose a location appropriate for your users and deployment. This choice is important and may not be changeable later.
3. Start in **production mode**. Do not use open/test rules for a deployed app.

GMatrixMint stores each user's data under `users/{uid}/...`. The repository's `firestore.rules` restricts access to the signed-in user's own records and validates transaction fields.

## 5. Create Cloud Storage

1. Open **Storage** in the Firebase Console and create the default bucket.
2. Select the bucket location and follow the console prompts for the project's billing plan. Cloud Storage for Firebase requires the **Blaze (pay-as-you-go)** plan for new setups; review current pricing and set budget alerts before uploading real files.
3. The included `storage.rules` restricts each user's files to `users/{uid}/documents/` and limits uploads to 15 MiB and supported image, PDF and CSV types.

Do not replace these rules with public read/write access.

## 6. Install and select the Firebase CLI project

Install the Firebase CLI using its [official installation guide](https://firebase.google.com/docs/cli), then from the GMintMatrix project root:

```bash
firebase login
firebase use --add
```

Choose the same Firebase project ID as `VITE_FIREBASE_PROJECT_ID` and assign it the `default` alias. This creates a local `.firebaserc`, which is intentionally ignored by Git. Check the selected project before deploying:

```bash
firebase use
```

The checked-in `.firebaserc.example` is only a placeholder; do not deploy while it still contains `YOUR_FIREBASE_PROJECT_ID`.

## 7. Deploy rules and Hosting

Deploy the included Firestore and Storage rules:

```bash
firebase deploy --only firestore:rules,storage
```

Build the frontend and deploy it to Firebase Hosting:

```bash
npm install
npm run build
firebase deploy --only hosting
```

The existing `firebase.json` publishes `dist/` and rewrites app routes to `index.html`; no Hosting initialization step is needed. The Hosting URL appears in the CLI output. Add that domain to the Authorized domains list in step 3 if necessary.

## 8. Verify the setup

1. Run `npm run dev` and open the local URL.
2. Sign in with Google. Confirm the app loads an empty cloud ledger rather than local demo data.
3. Add a transaction and confirm it appears in the user's `users/{uid}/transactions` collection in Firestore.
4. Upload a permitted document and confirm it is stored beneath `users/{uid}/documents/` in Storage.
5. Confirm another signed-in user cannot read the first user's records or files.
6. If deploying, open the Hosting URL and repeat sign-in and data checks.

Gemini features need the separately configured backend described in [README.md](./README.md); Firebase Hosting, Firebase web config and Gemini credentials are separate concerns.

## Official references

- [Add Firebase to a JavaScript project](https://firebase.google.com/docs/web/setup)
- [Google sign-in for web](https://firebase.google.com/docs/auth/web/google-signin)
- [Create a Cloud Firestore database](https://firebase.google.com/docs/firestore/quickstart)
- [Get started with Cloud Storage for Firebase](https://firebase.google.com/docs/storage/web/start)
- [Firebase CLI](https://firebase.google.com/docs/cli)
