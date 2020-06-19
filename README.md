# Trimio Cloud Functions

Firebase Cloud Functions backend for Trimio. It keeps salon subscriptions in sync with the App Store by handling Apple's server notifications for auto-renewable subscriptions.

## How it works

`iapStatusUpdate` is an HTTPS function that Apple calls when a subscription changes. It:

1. Checks the shared secret sent with the notification.
2. Saves the notification to Firestore, without the secret.
3. Verifies the receipt with Apple, trying production first and falling back to sandbox for test purchases.
4. Updates the expiry date, latest receipt and auto-renew status of the matching salon.

| Response | Meaning |
| --- | --- |
| `200` | Notification handled |
| `400` | Invalid notification or receipt |
| `401` | Wrong or missing shared secret |
| `500` | Configuration, network or database error |

### Firestore collections

| Collection | Contents |
| --- | --- |
| `appStoreReceipt` | Notifications received from Apple |
| `salons` | Salons and their subscription, matched by `originalTransactionId` |

## Built with

- Node.js 8
- Firebase Cloud Functions and Cloud Firestore
- Axios
- App Store Server Notifications and the `verifyReceipt` API

## Run locally

You need npm, Java (for the Firestore emulator) and a Firebase CLI compatible with the Node.js 8 runtime.

```sh
cd functions
npm ci
cp -n .runtimeconfig.example.json .runtimeconfig.json
```

Set `apple.shared_secret` in `.runtimeconfig.json`, then start the Functions and Firestore emulators from the repository root.

```sh
cd ..
firebase emulators:start --only functions,firestore --project demo-trimio
```

The function is then available at `http://localhost:5001/demo-trimio/us-central1/iapStatusUpdate`. Receipt verification still contacts Apple.

## Deploy

Set the App Store shared secret in the Firebase functions config before deploying.

```sh
firebase functions:config:set apple.shared_secret="YOUR_SHARED_SECRET"
firebase deploy --only functions
```
