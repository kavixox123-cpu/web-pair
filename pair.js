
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
const logger = pino({ level: "silent" });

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

    try {
        num = validateNumber(req.query.number);

        if (!num) {
            return res.status(400).json({
                error: "Invalid phone number",
                message: "Enter a valid international phone number."
            });
        }

        if (activeSessions.has(num)) {
            return res.status(409).json({
                error: "Session already active",
                message: "A pairing request is already running."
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
                error: "Already registered",
                message: "This WhatsApp session is already linked."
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

            if (connection === "open") {
                console.log(`[KAVI X PRO] ${num} connected.`);
            }

            if (connection === "close") {
                console.log(
                    `[KAVI X PRO] ${num} connection closed.`,
                    lastDisconnect?.error?.message || ""
                );

                activeSessions.delete(num);
            }
        });

        await delay(2000);

        const code = await socket.requestPairingCode(num);

        const formattedCode =
            code?.match(/.{1,4}/g)?.join("-") || code;

        console.log("[KAVI X PRO] Pair code generated.");

        return res.status(200).json({
            code: formattedCode,
            status: "success",
            message: "Pair code generated successfully."
        });

    } catch (error) {
        console.error("[KAVI X PRO] Pair Error:", error);

        if (num) {
            activeSessions.delete(num);
        }

        if (!res.headersSent) {
            return res.status(503).json({
                error: "Service Unavailable",
                message: "Unable to generate pairing code. Please try again."
            });
        }
    }
});

export default router;
