
import express from "express";
import fs from "fs";
import path from "path";
import pino from "pino";

import {
    makeWASocket,
    useMultiFileAuthState,
    makeCacheableSignalKeyStore,
    Browsers,
    fetchLatestBaileysVersion
} from "@whiskeysockets/baileys";

import QRCode from "qrcode";

const router = express.Router();

const logger = pino({ level: "warn" });

const SESSION_DIR = path.join(process.cwd(), "qr_sessions");

fs.mkdirSync(SESSION_DIR, { recursive: true });

const activeSessions = new Map();

router.get("/", async (req, res) => {
    const sessionId = `session_${Date.now()}`;
    const sessionPath = path.join(SESSION_DIR, sessionId);

    let socket;
    let responseSent = false;

    const sendError = (status, message) => {
        if (!responseSent && !res.headersSent) {
            responseSent = true;
            res.status(status).json({
                status: "error",
                message
            });
        }
    };

    try {
        console.log("[KAVI X PRO] Starting QR connection...");

        const { state, saveCreds } =
            await useMultiFileAuthState(sessionPath);

        const { version } = await fetchLatestBaileysVersion();

        socket = makeWASocket({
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
            markOnlineOnConnect: false,

            connectTimeoutMs: 60000,
            defaultQueryTimeoutMs: 60000,
            keepAliveIntervalMs: 30000
        });

        activeSessions.set(sessionId, socket);

        socket.ev.on("creds.update", saveCreds);

        socket.ev.on("connection.update", async (update) => {
            const { connection, qr, lastDisconnect } = update;

            if (qr && !responseSent) {
                try {
                    const qrData = await QRCode.toDataURL(qr, {
                        errorCorrectionLevel: "M",
                        margin: 2,
                        width: 300
                    });

                    if (!responseSent && !res.headersSent) {
                        responseSent = true;

                        res.status(200).json({
                            status: "success",
                            qr: qrData,
                            message: "Scan this QR code using your own WhatsApp."
                        });

                        console.log("[KAVI X PRO] QR code sent.");
                    }
                } catch (error) {
                    console.error("[KAVI X PRO] QR error:", error);
                    sendError(500, "Could not create QR code.");
                }
            }

            if (connection === "open") {
                console.log("[KAVI X PRO] WhatsApp connected.");
            }

            if (connection === "close") {
                console.log(
                    "[KAVI X PRO] Connection closed:",
                    lastDisconnect?.error?.message || "Unknown"
                );

                activeSessions.delete(sessionId);
            }
        });

        // Stop waiting if no QR arrives.
        const timeout = setTimeout(() => {
            if (!responseSent) {
                sendError(408, "QR generation timed out. Please try again.");

                activeSessions.delete(sessionId);

                if (socket) {
                    socket.end(undefined);
                }
            }
        }, 45000);

        res.on("close", () => {
            if (!responseSent) {
                clearTimeout(timeout);
                activeSessions.delete(sessionId);

                if (socket) {
                    socket.end(undefined);
                }
            }
        });

    } catch (error) {
        console.error("[KAVI X PRO] QR setup error:", error);

        activeSessions.delete(sessionId);

        sendError(
            503,
            error.message || "Unable to start QR connection."
        );
    }
});

export default router;
