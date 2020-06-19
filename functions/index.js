const functions = require("firebase-functions");
const admin = require("firebase-admin");
const axios = require("axios");

admin.initializeApp();
const db = admin.firestore();

const PRODUCTION_URL = "https://buy.itunes.apple.com/verifyReceipt";
const SANDBOX_URL = "https://sandbox.itunes.apple.com/verifyReceipt";

// Status codes returned by verifyReceipt
const STATUS_VALID = 0;
const STATUS_SANDBOX_RECEIPT = 21007;

const REQUEST_TIMEOUT_MS = 10000;

const getSharedSecret = () => {
    const { apple } = functions.config();

    if (!apple || !apple.shared_secret) {
        throw new Error("apple.shared_secret is not configured");
    }

    return apple.shared_secret;
};

const postReceipt = async (url, receiptData) => {
    const response = await axios.post(
        url,
        {
            "receipt-data": receiptData,
            password: getSharedSecret(),
            "exclude-old-transactions": true,
        },
        { timeout: REQUEST_TIMEOUT_MS }
    );

    return response.data;
};

// Try production first, and fall back to sandbox if Apple says it is a sandbox receipt
const verifyReceipt = async (receiptData) => {
    const result = await postReceipt(PRODUCTION_URL, receiptData);

    if (result.status === STATUS_SANDBOX_RECEIPT) {
        return postReceipt(SANDBOX_URL, receiptData);
    }

    return result;
};

// Apple includes the shared secret in the notification, so remove it before saving
const saveNotification = (notification) => {
    const receipt = Object.assign({}, notification);
    delete receipt.password;

    return db.collection("appStoreReceipt").add({ receipt });
};

// Update the subscription of every salon linked to the verified receipt
const updateSalons = async (verifiedReceipt, notification) => {
    // Only one transaction is returned since we exclude old transactions
    const latestTransaction = verifiedReceipt.latest_receipt_info[0];
    const originalTransactionId = latestTransaction.original_transaction_id;

    const subscription = {
        originalTransactionId,
        latestReceiptData: verifiedReceipt.latest_receipt,
        latestExpiresDate: admin.firestore.Timestamp.fromMillis(
            parseInt(latestTransaction.expires_date_ms, 10)
        ),
    };

    // Keep the saved status if Apple did not send one
    if (notification.auto_renew_status !== undefined) {
        subscription.autoRenewStatus = notification.auto_renew_status === "true";
    }

    const salons = await db
        .collection("salons")
        .where("originalTransactionId", "==", originalTransactionId)
        .get();

    return Promise.all(
        salons.docs.map((salon) => salon.ref.set(subscription, { merge: true }))
    );
};

// Receives App Store server notifications about subscription changes
exports.iapStatusUpdate = functions.https.onRequest(async (req, res) => {
    const notification = req.body || {};

    try {
        if (notification.password !== getSharedSecret()) {
            console.log("unauthorized notification");
            return res.status(401).end();
        }

        if (!notification.unified_receipt) {
            console.log("invalid notification");
            return res.status(400).end();
        }

        console.log(notification.notification_type);

        await saveNotification(notification);

        const receiptData = notification.unified_receipt.latest_receipt;
        if (!receiptData) {
            console.log("notification has no receipt");
            return res.status(400).end();
        }

        const verifiedReceipt = await verifyReceipt(receiptData);
        console.log("verifyReceipt status:", verifiedReceipt.status);

        if (verifiedReceipt.status !== STATUS_VALID) {
            return res.status(400).end();
        }

        const transactions = verifiedReceipt.latest_receipt_info;
        if (!transactions || !transactions.length) {
            console.log("receipt has no transactions");
            return res.status(400).end();
        }

        await updateSalons(verifiedReceipt, notification);

        return res.status(200).end();
    } catch (error) {
        console.log("an error occurred handling the subscription:", error.message);
        return res.status(500).end();
    }
});
