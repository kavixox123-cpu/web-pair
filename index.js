
import express from "express";
import path from "path";
import fs from "fs";
import dotenv from "dotenv";
import { fileURLToPath } from "url";
import * as mega from "megajs";

import pairRouter from "./pair.js";
import qrRouter from "./qr.js";

dotenv.config({ path: "./config.env" });

const app = express();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(__dirname));

const auth = {
    email: process.env.MEGA_EMAIL?.trim(),
    password: process.env.MEGA_PASSWORD,
    userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36"
};

export const upload = (filePath, fileName) => {
    return new Promise((resolve, reject) => {
        let storage;
        let finished = false;

        const cleanup = () => {
            try {
                storage?.close();
            } catch (_) {}
        };

        const fail = (error) => {
            if (finished) return;
            finished = true;
            cleanup();
            reject(error);
        };

        try {
            if (!auth.email || !auth.password) {
                throw new Error("MEGA credentials missing.");
            }

            if (!fs.existsSync(filePath)) {
                throw new Error("File not found.");
            }

            storage = new mega.Storage(auth);

            storage.once("error", fail);

            storage.once("ready", () => {
                if (finished) return;

                const readStream = fs.createReadStream(filePath);
                const uploadStream = storage.upload({
                    name: fileName,
                    allowUploadBuffering: true
                });

                readStream.once("error", fail);
                uploadStream.once("error", fail);

                uploadStream.once("complete", (file) => {
                    file.link((error, url) => {
                        if (error) return fail(error);

                        finished = true;
                        cleanup();
                        resolve(url);
                    });
                });

                readStream.pipe(uploadStream);
            });

        } catch (error) {
            fail(error);
        }
    });
};

export const download = (url) => {
    return new Promise((resolve, reject) => {
        try {
            if (!url) {
                throw new Error("MEGA URL required.");
            }

            const file = mega.File.fromURL(url);

            file.loadAttributes((error) => {
                if (error) return reject(error);

                file.downloadBuffer((error, buffer) => {
                    if (error) return reject(error);
                    resolve(buffer);
                });
            });

        } catch (error) {
            reject(error);
        }
    });
};

app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "pair.html"));
});

app.use("/pair", pairRouter);
app.use("/qr", qrRouter);

app.get("/health", (req, res) => {
    res.json({
        status: "online",
        name: "KAVI X PRO"
    });
});

app.use((req, res) => {
    res.status(404).json({
        status: "error",
        message: "Route not found."
    });
});

const PORT = process.env.PORT || 8000;

app.listen(PORT, "0.0.0.0", () => {
    console.log("--------------------------------");
    console.log("       KAVI X PRO ONLINE");
    console.log("--------------------------------");
    console.log(`Server running on port ${PORT}`);
});
