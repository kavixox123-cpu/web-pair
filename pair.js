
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

const sleep = (ms) =>
    new Promise(resolve => setTimeout(resolve, ms));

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

function getPairingCode(socket, number) {
    return new Promise((resolve, reject) => {
        let requested = false;
        let finished = false;
        let timer;

        const cleanup = () => {
            clearTimeout(timer);
            socket.ev.off("connection.update", onUpdate);
        };

        const fail = (error) => {
            if (finished) return;

            finished = true;
            cleanup();
            reject(error);
        };

        const onUpdate = async (update) => {
            if (update.connection === "close") {
                fail(new Error("WhatsApp connection closed."));
                return;
            }

            if (
                update.connection === "connecting" &&
                !requested
            ) {
                requested = true;

                try {
                    // Allow the WebSocket to initialize.
                    await sleep(3000);

                    if (finished) return;

                    const code =
                        await socket.requestPairingCode(number);

                    if (!code) {
                        throw new Error(
                            "Pairing code was not generated."
                        );
                    }

                    finished = true;
                    cleanup();
                    resolve(code);

                } catch (error) {
                    fail(error);
                }
            }
        };

        socket.ev.on("connection.update", onUpdate);

        timer = setTimeout(() => {
            fail(
                new Error("Pairing request timed out. Try again.")
            );
        }, 30000);
    });
}

router.get("/", async (req, res) => {
    let number;
    let socket;

    try {
        number = validateNumber(req.query.number);

        if (!number) {
            return res.status(400).json({
                status: "error",
                message: "Enter a valid phone number with country code."
            });
        }

        if (activeSessions.has(number)) {
            return res.status(409).json({
                status: "error",
                message: "Pairing is already active for this number."
            });
        }

        const sessionPath = path.join(SESSION_DIR, number);

        const { state, saveCreds } =
            await useMultiFileAuthState(sessionPath);

        if (state.creds.registered) {
            return res.status(409).json({
                status: "error",
                message: "This session is already linked."
            });
        }

        console.log("[KAVI X PRO] Starting connection...");

        const { version } =
            await fetchLatestBaileysVersion();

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

        activeSessions.set(number, socket);

        socket.ev.on("creds.update", saveCreds);

        socket.ev.on("connection.update", (update) => {
            if (update.connection === "open") {
                console.log(
                    "[KAVI X PRO] WhatsApp connected successfully."
                );
            }

            if (update.connection === "close") {
                console.log(
                    "[KAVI X PRO] Connection closed:",
                    update.lastDisconnect?.error?.message ||
                    "Unknown error"
                );

                if (activeSessions.get(number) === socket) {
                    activeSessions.delete(number);
                }
            }
        });

        // Wait for the connection before requesting the code.
        const pairingCode =
            await getPairingCode(socket, number);

        const formattedCode =
            pairingCode.match(/.{1,4}/g)?.join("-") ||
            pairingCode;

        console.log("[KAVI X PRO] Pairing code generated.");

        return res.status(200).json({
            status: "success",
            code: formattedCode,
            message: "Pairing code generated successfully."
        });

    } catch (error) {
        console.error(
            "[KAVI X PRO] Pairing error:",
            error
        );

        if (number && activeSessions.get(number) === socket) {
            activeSessions.delete(number);
        }

        if (socket) {
            try {
                socket.end(error);
            } catch (_) {}
        }

        if (!res.headersSent) {
            return res.status(503).json({
                status: "error",
                message:
                    error.message ||
                    "Unable to generate pairing code."
            });
        }
    }
});

export default router;
