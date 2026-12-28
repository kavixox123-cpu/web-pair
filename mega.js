
import * as mega from "megajs";
import fs from "fs";
import dotenv from "dotenv";

dotenv.config({ path: "./config.env" });

const auth = {
    email: process.env.MEGA_EMAIL?.trim(),
    password: process.env.MEGA_PASSWORD,
    userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36"
};

const validateAuth = () => {
    if (!auth.email || !auth.password) {
        throw new Error("MEGA credentials missing.");
    }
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
            validateAuth();

            if (!fs.existsSync(filePath)) {
                return reject(new Error("File not found."));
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
                    if (finished) return;

                    file.link((error, url) => {
                        if (error) {
                            fail(error);
                            return;
                        }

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
                return reject(new Error("MEGA URL required."));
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
