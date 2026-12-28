
import express from "express";
import pino from "pino";
import path from "path";
import {
    makeWASocket,
    useMultiFileAuthState,
    makeCacheableSignalKeyStore,
    Browsers,
    fetchLatestBaileysVersion
} from "@whiskeysockets/baileys";
import pn from "awesome-phonenumber";

const router = express.Router();

const logger = pino({ level: "warn" });

const SESSION_DIR = path.join(process.cwd(), "sessions");
const activeSessions = new Map();

function validateNumber(number) {
    if (!number || typeof number !== "string") {
        return null;
    }

    const clean = number.replace(/\D/g, "");

    if (!/^\d{10,15}$/.test(clean)) {
        return null;
    }

    const phone = pn("+" + clean);

    if (!phone.isValid()) {
        return null;
    }

    return phone.getNumber("e164").replace("+", "");
}

router.get("/", async (req, res) => {
    let number;

    try {
        number = validateNumber(req.query.number);

        if (!number) {
            return res.status(400).json({
                error: "Invalid phone number",
                message: "Enter a valid number with country code."
            });
        }

        if (activeSessions.has(number)) {
            return res.status(409).json({
                error: "Pairing already active",
                message: "This number already has an active pairing request."
            });
        }

        const sessionPath = path.join(SESSION_DIR, number);

        const { state, saveCreds } =
            await useMultiFileAuthState(sessionPath);

        if (state.creds.registered) {
            return res.status(409).json({
                error: "Already registered",
                message: "This session is already linked."
            });
        }

        console.log("[KAVI X PRO] Starting connection...");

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
            markOnlineOnConnect: false,
            connectTimeoutMs: 60000,
            defaultQueryTimeoutMs: 60000,
            keepAliveIntervalMs: 30000
        });

        activeSessions.set(number, socket);

        socket.ev.on("creds.update", saveCreds);

        socket.ev.on("connection.update", (update) => {
            if (update.connection === "open") {
                console.log("[KAVI X PRO] WhatsApp connected.");
            }

            if (update.connection === "close") {
                console.log(
                    "[KAVI X PRO] Connection closed:",
                    update.lastDisconnect?.error?.message || "Unknown"
                );

                if (activeSessions.get(number) === socket) {
                    activeSessions.delete(number);
                }
            }
        });

        // Ask Baileys for the pairing code.
        const pairingCode = await socket.requestPairingCode(number);

        const formattedCode =
            pairingCode.match(/.{1,4}/g)?.join("-") || pairingCode;

        console.log("[KAVI X PRO] Pairing code generated.");

        return res.status(200).json({
            status: "success",
            code: formattedCode,
            message: "Pairing code generated. Enter it in WhatsApp Linked Devices."
        });

    } catch (error) {
        console.error("[KAVI X PRO] Pair error:", error);

        if (number && activeSessions.has(number)) {
            activeSessions.delete(number);
        }

        if (!res.headersSent) {
            return res.status(503).json({
                error: "Pairing failed",
                message: error.message || "Unable to generate pairing code."
            });
        }
    }
});

export default router;
