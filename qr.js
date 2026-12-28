
import express from "express";
import pino from "pino";
import {
    makeWASocket,
    useMultiFileAuthState,
    makeCacheableSignalKeyStore,
    Browsers,
    fetchLatestBaileysVersion
} from "@whiskeysockets/baileys";
import fs from "fs";
import path from "path";

const router = express.Router();
const logger = pino({ level: "silent" });

const SESSION_DIR = path.join(process.cwd(), "qr_sessions");

if (!fs.existsSync(SESSION_DIR)) {
    fs.mkdirSync(SESSION_DIR, { recursive: true });
}

let qrSocket = null;
let currentQR = null;
let qrStatus = "disconnected";

router.get("/", async (req, res) => {
    try {
        if (qrSocket) {
            return res.status(409).json({
                status: "error",
                message: "QR session is already running."
            });
        }

        const { state, saveCreds } =
            await useMultiFileAuthState(SESSION_DIR);

        if (state.creds.registered) {
            return res.json({
                status: "connected",
                message: "WhatsApp is already linked."
            });
        }

        const { version } = await fetchLatestBaileysVersion();

        const socket = makeWASocket({
            version,
            auth: {
                creds: state.creds,
                keys: makeCacheableSignalKeyStore(
                    state.keys,
                    logger
                )
            },
            logger,
            browser: Browsers.windows("Chrome"),
            printQRInTerminal: false,
            markOnlineOnConnect: false
        });

        qrSocket = socket;
        qrStatus = "connecting";
        currentQR = null;

        socket.ev.on("creds.update", saveCreds);

        socket.ev.on("connection.update", (update) => {
            if (update.qr) {
                currentQR = update.qr;
                qrStatus = "qr_ready";
            }

            if (update.connection === "open") {
                qrStatus = "connected";
                currentQR = null;
            }

            if (update.connection === "close") {
                qrStatus = "disconnected";
                currentQR = null;
                qrSocket = null;
            }
        });

        return res.json({
            status: "started",
            message: "QR session started. Check /qr/code for the QR code."
        });

    } catch (error) {
        qrSocket = null;
        console.error("QR Error:", error);

        return res.status(500).json({
            status: "error",
            message: error.message
        });
    }
});

router.get("/code", (req, res) => {
    if (qrStatus === "connected") {
        return res.json({
            status: "connected",
            message: "WhatsApp connected successfully."
        });
    }

    if (!currentQR) {
        return res.status(202).json({
            status: qrStatus,
            message: "QR code is not ready yet. Try again shortly."
        });
    }

    return res.json({
        status: "qr_ready",
        qr: currentQR
    });
});

router.get("/status", (req, res) => {
    res.json({ status: qrStatus });
});

router.post("/stop", async (req, res) => {
    if (qrSocket) {
        qrSocket.end(undefined);
        qrSocket = null;
    }

    currentQR = null;
    qrStatus = "disconnected";

    return res.json({
        status: "success",
        message: "QR session stopped."
    });
});

export default router;
