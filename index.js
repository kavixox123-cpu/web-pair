
```js
import express from "express";
import { fileURLToPath } from "url";
import path from "path";
import { EventEmitter } from "events";

import pairRouter from "./pair.js";
import qrRouter from "./qr.js";

const app = express();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT || 8000;

// Kavi WhatsApp Pairing Server
const APP_NAME = "Kavi WhatsApp Pairing";
const AUTHOR = "Kavishka Chamod";

EventEmitter.defaultMaxListeners = 500;

app.disable("x-powered-by");

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(__dirname));

// Home page
app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "pair.html"));
});

// Pair and QR routes
app.use("/pair", pairRouter);
app.use("/qr", qrRouter);

// 404 handler
app.use((req, res) => {
    res.status(404).send("404 - Page Not Found");
});

// Error handler
app.use((err, req, res, next) => {
    console.error("Server Error:", err.message);
    res.status(500).send("Internal Server Error");
});

// Start server
app.listen(PORT, () => {
    console.log("================================");
    console.log(` ${APP_NAME}`);
    console.log(` Created by: ${AUTHOR}`);
    console.log(` Port: ${PORT}`);
    console.log("================================");
});

export default app;
```