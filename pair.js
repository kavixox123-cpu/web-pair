
import express from "express";
import fs from "fs";
import path from "path";
import pino from "pino";

import {
    makeWASocket,
    useMultiFileAuthState,
    delay,
    makeCacheableSignalKeyStore,
    Browsers,
    fetchLatestBaileysVersion,
} from "@whiskeysockets/baileys";

import pn from "awesome-phonenumber";
import { fileURLToPath } from "url";

const router = express.Router();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SESSION_DIR = path.join(__dirname, "sessions");
const logger = pino({ level: "warn" });

const activeSessions = new Map();

fs.mkdirSync(SESSION_DIR, { recursive: true });

function validateNumber(number) {
    if (!number || typeof number !== "string") {
        return null;
    }

    const cleanNumber = number.replace(/\D/g, "");

    if (!/^\d{10,15}$/.test(cleanNumber)) {
        return null;
    }

    const phone = pn("+" + cleanNumber);

    if (!phone.isValid()) {
        return null;
    }

    return phone.getNumber("e164").replace("+", "");
}

router.get("/", async (req, res) => {
    let num;
    let socket;

    try {
        num = validateNumber(req.query.number);

        if (!num) {
            return res.status(400).json({
                status: "error",
                message: "Invalid phone number."
            });
        }

        if (activeSessions.has(num)) {
            return res.status(409).json({
                status: "error",
                message: "Pairing request already active."
            });
        }

        const sessionPath = path.join(SESSION_DIR, num);

        await fs.promises.mkdir(sessionPath, {
            recursive: true
        });

        const { state, saveCreds } =
            await useMultiFileAuthState(sessionPath);

        if (state.creds.registered) {
            return res.status(409).json({
                status: "error",
                message: "This number is already linked. Use a new session."
            });
        }

        console.log("[KAVI X PRO] Fetching WhatsApp version...");

        const { version } = await fetchLatestBaileysVersion();

        console.log("[KAVI X PRO] Starting WhatsApp connection...");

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
            keepAliveIntervalMs: 30000,

            generateHighQualityLinkPreview: false
        });

        activeSessions.set(num, socket);

        socket.ev.on("creds.update", saveCreds);

        socket.ev.on("connection.update", (update) => {
            const { connection, lastDisconnect } = update;

            if (connection === "connecting") {
                console.log("[KAVI X PRO] Connecting...");
            }

            if (connection === "open") {
                console.log("[KAVI X PRO] WhatsApp connected!");
            }

            if (connection === "close") {
                console.log(
                    "[KAVI X PRO] Connection closed:",
                    lastDisconnect?.error?.message || "Unknown error"
                );

                activeSessions.delete(num);
            }
        });

        // Allow the socket time to initialize.
        await delay(5000);

        console.log("[KAVI X PRO] Requesting pairing code...");

        const code = await socket.requestPairingCode(num);

        if (!code) {
            throw new Error("WhatsApp returned an empty pairing code.");
        }

        const formattedCode =
            code.match(/.{1,4}/g)?.join("-") || code;

        console.log("[KAVI X PRO] Pairing code generated successfully.");

        return res.status(200).json({
            status: "success",
            code: formattedCode,
            message: "Pairing code generated successfully."
        });

    } catch (error) {
        console.error(
            "[KAVI X PRO] Pair Error:",
            error?.stack || error
        );

        if (num) {
            activeSessions.delete(num);
        }

        if (!res.headersSent) {
            return res.status(503).json({
                status: "error",
                message: "Unable to generate pairing code.",
                error: error?.message || "Unknown error"
            });
        }
    }
});

export default router;
