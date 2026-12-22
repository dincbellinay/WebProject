import { createServer } from "node:http";
import { mkdir, readFile } from "node:fs/promises";
import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const projectFolder = dirname(fileURLToPath(import.meta.url));
const dataFolder = resolve(projectFolder, "data");
const databaseFile = resolve(dataFolder, "film-sitesi.db");
const port = Number(process.env.PORT) || 3000;
const scrypt = promisify(scryptCallback);
const sessionLength = 7 * 24 * 60 * 60 * 1000;

await mkdir(dataFolder, { recursive: true });

const database = new DatabaseSync(databaseFile);

database.exec(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS media (
        id INTEGER PRIMARY KEY,
        title TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('film', 'dizi')),
        image TEXT NOT NULL,
        description TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS favorites (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, media_id)
    );

    CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL
    );
`);

const favoriteColumns = database.prepare("PRAGMA table_info(favorites)").all();

if (!favoriteColumns.some((column) => column.name === "user_id")) {
    database.exec(`
        BEGIN;
        ALTER TABLE favorites RENAME TO favorites_legacy;
        CREATE TABLE favorites (
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (user_id, media_id)
        );
        COMMIT;
    `);
}

const imagePathMigrations = [
    ["image/f1.jpg", "image/spider-man-poster.jpg"],
    ["image/f2.jpg", "image/hulk-poster.jpg"],
    ["image/f4.jpg", "image/daredevil-poster.jpg"],
    ["image/f5.jpg", "image/hobbit-poster.jpg"],
    ["image/f6.jpeg", "image/incredibles-2-poster.jpg"],
    ["image/f7.jpg", "image/dark-poster.jpg"],
    ["image/f8.jpeg", "image/coco-poster.jpg"],
    ["image/f9.jpeg", "image/encanto-poster.jpg"],
    ["image/f10.jpg", "image/ralph-breaks-the-internet-poster.jpg"],
    ["image/frozen-poster.svg", "image/frozen-2-poster.jpg"],
    ["image/wednesday-poster.svg", "image/wednesday-poster.jpg"],
    ["image/stranger-things-poster.svg", "image/stranger-things-poster.jpg"]
];

for (const [oldPath, newPath] of imagePathMigrations) {
    database.prepare("UPDATE media SET image = ? WHERE image = ?").run(newPath, oldPath);
}

database.prepare(`
    UPDATE media
    SET title = ?, image = ?, description = ?
    WHERE title = ? AND type = ?
`).run(
    "Frozen II",
    "image/frozen-2-poster.jpg",
    "Anna, Elsa ve arkadaşları geçmişin gizemini çözmek için yeni bir yolculuğa çıkar.",
    "Frozen",
    "film"
);

const mediaItems = [
    ["Spider-Man", "film", "image/spider-man-poster.jpg", "New York'u korumaya çalışan genç bir kahraman."],
    ["Hulk", "film", "image/hulk-poster.jpg", "Bruce Banner'ın dönüşümünü anlatan bir macera."],
    ["Luca", "film", "image/f3.jpeg", "İtalya kıyılarında geçen bir dostluk hikayesi."],
    ["Daredevil", "dizi", "image/daredevil-poster.jpg", "Gündüz avukat, gece adalet arayan bir kahraman."],
    ["The Hobbit", "film", "image/hobbit-poster.jpg", "Bilbo Baggins'in fantastik yolculuğu."],
    ["İnanılmaz Aile 2", "film", "image/incredibles-2-poster.jpg", "Parr ailesi yeni bir maceraya atılıyor."],
    ["Dark", "dizi", "image/dark-poster.jpg", "Küçük bir kasabada başlayan gizemli olaylar."],
    ["Coco", "film", "image/coco-poster.jpg", "Müzik ve aile üzerine renkli bir hikaye."],
    ["Encanto", "film", "image/encanto-poster.jpg", "Özel yetenekleri olan bir ailenin hikayesi."],
    ["Ralph ve İnternet", "film", "image/ralph-breaks-the-internet-poster.jpg", "Ralph ve Vanellope internet dünyasında."],
    ["Rapunzel", "film", "image/rapunzel.jpg", "Rapunzel, kuledeki hayatından çıkıp dünyayı keşfetmek için yola çıkar."],
    ["Moana", "film", "image/moana-poster.svg", "Moana, adasını kurtarmak için okyanusta cesur bir yolculuğa çıkar."],
    ["Frozen II", "film", "image/frozen-2-poster.jpg", "Anna, Elsa ve arkadaşları geçmişin gizemini çözmek için yeni bir yolculuğa çıkar."],
    ["Wednesday", "dizi", "image/wednesday-poster.jpg", "Wednesday, yeni okulunda gizemli olayları araştırır."],
    ["Stranger Things", "dizi", "image/stranger-things-poster.jpg", "Bir kasabada yaşanan gizemli olaylar arkadaşları bir araya getirir."]
];

const addMediaIfMissing = database.prepare(`
    INSERT INTO media (title, type, image, description)
    SELECT ?, ?, ?, ?
    WHERE NOT EXISTS (
        SELECT 1 FROM media WHERE title = ? AND type = ?
    )
`);

for (const item of mediaItems) {
    addMediaIfMissing.run(...item, item[0], item[1]);
}

function sendJson(response, statusCode, data) {
    response.writeHead(statusCode, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
    });
    response.end(JSON.stringify(data));
}

async function readJson(request) {
    let body = "";

    for await (const chunk of request) {
        body += chunk;

        if (body.length > 10000) {
            const error = new Error("İstek içeriği çok büyük.");
            error.statusCode = 413;
            throw error;
        }
    }

    try {
        return JSON.parse(body);
    } catch {
        const error = new Error("Geçerli bir JSON gönderilmelidir.");
        error.statusCode = 400;
        throw error;
    }
}

function getMedia(requestUrl) {
    const type = requestUrl.searchParams.get("type");

    if (type !== "film" && type !== "dizi") {
        return { error: "Film veya dizi türü seçilmelidir." };
    }

    const items = database.prepare(`
        SELECT id, title, type, image, description
        FROM media
        WHERE type = ?
        ORDER BY title
    `).all(type);

    return { items };
}

function getSessionToken(request) {
    const cookieHeader = request.headers.cookie || "";
    const sessionCookie = cookieHeader
        .split(";")
        .map((cookie) => cookie.trim())
        .find((cookie) => cookie.startsWith("film_session="));

    return sessionCookie ? sessionCookie.slice("film_session=".length) : "";
}

function hashToken(token) {
    return createHash("sha256").update(token).digest("hex");
}

function getCurrentUser(request) {
    const token = getSessionToken(request);

    if (!token) {
        return null;
    }

    const session = database.prepare(`
        SELECT users.id, users.username, sessions.expires_at
        FROM sessions
        JOIN users ON users.id = sessions.user_id
        WHERE sessions.token_hash = ?
    `).get(hashToken(token));

    if (!session) {
        return null;
    }

    if (session.expires_at <= Date.now()) {
        database.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
        return null;
    }

    return { id: session.id, username: session.username };
}

async function handleApi(request, response, requestUrl) {
    if (request.method === "GET" && requestUrl.pathname === "/api/me") {
        sendJson(response, 200, { user: getCurrentUser(request) });
        return;
    }

    if (request.method === "POST" && requestUrl.pathname === "/api/register") {
        const data = await readJson(request);
        const username = typeof data?.username === "string" ? data.username.trim() : "";
        const password = typeof data?.password === "string" ? data.password : "";

        if (username.length < 3 || username.length > 30 || password.length < 8 || password.length > 128) {
            sendJson(response, 400, { error: "Kullanıcı adı 3-30, şifre 8-128 karakter olmalıdır." });
            return;
        }

        const existingUser = database.prepare("SELECT id FROM users WHERE username = ?").get(username);

        if (existingUser) {
            sendJson(response, 409, { error: "Bu kullanıcı adı zaten alınmış." });
            return;
        }

        const salt = randomBytes(16).toString("hex");
        const passwordHash = (await scrypt(password, salt, 64)).toString("hex");

        database.prepare(`
            INSERT INTO users (username, password_hash, salt)
            VALUES (?, ?, ?)
        `).run(username, passwordHash, salt);

        sendJson(response, 201, { message: "Hesap oluşturuldu. Şimdi giriş yapabilirsin." });
        return;
    }

    if (request.method === "POST" && requestUrl.pathname === "/api/login") {
        const data = await readJson(request);
        const username = typeof data?.username === "string" ? data.username.trim() : "";
        const password = typeof data?.password === "string" ? data.password : "";
        const user = database.prepare(`
            SELECT id, username, password_hash, salt
            FROM users
            WHERE username = ?
        `).get(username);

        if (!user || !password || password.length > 128) {
            sendJson(response, 401, { error: "Kullanıcı adı veya şifre hatalı." });
            return;
        }

        const passwordHash = await scrypt(password, user.salt, 64);
        const savedHash = Buffer.from(user.password_hash, "hex");

        if (!timingSafeEqual(passwordHash, savedHash)) {
            sendJson(response, 401, { error: "Kullanıcı adı veya şifre hatalı." });
            return;
        }

        const token = randomBytes(32).toString("hex");
        const tokenHash = hashToken(token);
        const expiresAt = Date.now() + sessionLength;

        database.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());
        database.prepare(`
            INSERT INTO sessions (token_hash, user_id, expires_at)
            VALUES (?, ?, ?)
        `).run(tokenHash, user.id, expiresAt);

        response.setHeader(
            "Set-Cookie",
            `film_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${sessionLength / 1000}`
        );
        sendJson(response, 200, { message: "Giriş yapıldı." });
        return;
    }

    if (request.method === "POST" && requestUrl.pathname === "/api/logout") {
        const token = getSessionToken(request);

        if (token) {
            database.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
        }

        response.setHeader("Set-Cookie", "film_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
        sendJson(response, 200, { message: "Çıkış yapıldı." });
        return;
    }

    if (request.method === "GET" && requestUrl.pathname === "/api/media") {
        const result = getMedia(requestUrl);

        if (result.error) {
            sendJson(response, 400, { error: result.error });
            return;
        }

        sendJson(response, 200, result.items);
        return;
    }

    let user = null;

    if (requestUrl.pathname.startsWith("/api/favorites")) {
        user = getCurrentUser(request);

        if (!user) {
            sendJson(response, 401, { error: "Listeni kullanmak için önce giriş yapmalısın." });
            return;
        }
    }

    if (request.method === "GET" && requestUrl.pathname === "/api/favorites") {
        const items = database.prepare(`
            SELECT media.id, media.title, media.type, media.image, media.description
            FROM favorites
            JOIN media ON media.id = favorites.media_id
            WHERE favorites.user_id = ?
            ORDER BY favorites.created_at DESC
        `).all(user.id);

        sendJson(response, 200, items);
        return;
    }

    if (request.method === "POST" && requestUrl.pathname === "/api/favorites") {
        const data = await readJson(request);
        const mediaId = Number(data?.mediaId);

        if (!Number.isInteger(mediaId) || mediaId < 1) {
            sendJson(response, 400, { error: "Geçerli bir içerik seçilmelidir." });
            return;
        }

        const media = database.prepare("SELECT id FROM media WHERE id = ?").get(mediaId);

        if (!media) {
            sendJson(response, 404, { error: "İçerik bulunamadı." });
            return;
        }

        const result = database.prepare(`
            INSERT OR IGNORE INTO favorites (user_id, media_id)
            VALUES (?, ?)
        `).run(user.id, mediaId);

        sendJson(response, result.changes ? 201 : 200, { message: "İçerik listene eklendi." });
        return;
    }

    const favoriteMatch = requestUrl.pathname.match(/^\/api\/favorites\/(\d+)$/);

    if (request.method === "DELETE" && favoriteMatch) {
        const result = database.prepare(
            "DELETE FROM favorites WHERE user_id = ? AND media_id = ?"
        ).run(user.id, Number(favoriteMatch[1]));

        if (result.changes === 0) {
            sendJson(response, 404, { error: "Bu içerik listende bulunamadı." });
            return;
        }

        sendJson(response, 200, { message: "İçerik listenden çıkarıldı." });
        return;
    }

    if (request.method === "POST" && requestUrl.pathname === "/api/messages") {
        const data = await readJson(request);
        const name = typeof data?.name === "string" ? data.name.trim() : "";
        const email = typeof data?.email === "string" ? data.email.trim() : "";
        const message = typeof data?.message === "string" ? data.message.trim() : "";

        if (!name || name.length > 80 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
            email.length > 160 || !message || message.length > 2000) {
            sendJson(response, 400, { error: "Ad, geçerli e-posta ve 2000 karakterden kısa mesaj girilmelidir." });
            return;
        }

        database.prepare(`
            INSERT INTO messages (name, email, message)
            VALUES (?, ?, ?)
        `).run(name, email, message);

        sendJson(response, 201, { message: "Mesajın kaydedildi. Teşekkürler!" });
        return;
    }

    sendJson(response, 404, { error: "API adresi bulunamadı." });
}

function getContentType(filePath) {
    const extension = extname(filePath);
    const types = {
        ".css": "text/css; charset=utf-8",
        ".html": "text/html; charset=utf-8",
        ".jpeg": "image/jpeg",
        ".jpg": "image/jpeg",
        ".js": "text/javascript; charset=utf-8",
        ".png": "image/png",
        ".svg": "image/svg+xml; charset=utf-8"
    };

    return types[extension] || "application/octet-stream";
}

async function serveFile(requestUrl, response) {
    let pathname;

    try {
        pathname = decodeURIComponent(requestUrl.pathname);
    } catch {
        response.writeHead(400);
        response.end("Geçersiz adres.");
        return;
    }

    const relativePath = pathname === "/" ? "index.html" : pathname.slice(1);
    const filePath = resolve(projectFolder, relativePath);

    if (!filePath.startsWith(projectFolder + sep) || relativePath.startsWith("data/")) {
        response.writeHead(404);
        response.end("Sayfa bulunamadı.");
        return;
    }

    try {
        const file = await readFile(filePath);
        response.writeHead(200, {
            "Content-Type": getContentType(filePath),
            "X-Content-Type-Options": "nosniff"
        });
        response.end(file);
    } catch (error) {
        if (error.code === "ENOENT" || error.code === "EISDIR") {
            response.writeHead(404);
            response.end("Sayfa bulunamadı.");
            return;
        }

        throw error;
    }
}

const server = createServer(async (request, response) => {
    const requestUrl = new URL(request.url, `http://${request.headers.host || "localhost"}`);

    try {
        if (requestUrl.pathname.startsWith("/api/")) {
            await handleApi(request, response, requestUrl);
            return;
        }

        if (request.method !== "GET") {
            response.writeHead(405, { Allow: "GET" });
            response.end("Bu istek yöntemi desteklenmiyor.");
            return;
        }

        await serveFile(requestUrl, response);
    } catch (error) {
        console.error("İstek işlenemedi:", error);
        sendJson(response, error.statusCode || 500, {
            error: error.statusCode ? error.message : "Sunucuda beklenmeyen bir hata oluştu."
        });
    }
});

server.listen(port, "0.0.0.0", () => {
    console.log(`Film sitesi http://localhost:${port} adresinde çalışıyor.`);
});
