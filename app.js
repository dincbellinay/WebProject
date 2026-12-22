async function getData(url, options) {
    let response;

    try {
        response = await fetch(url, options);
    } catch {
        throw new Error("Sunucuya ulaşılamadı.");
    }

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(data.error || "İstek tamamlanamadı.");
    }

    return data;
}
function setupTheme() {
    const themeButton = document.querySelector("[data-theme-toggle]");
    const savedTheme = localStorage.getItem("film-theme") || "dark";

    document.documentElement.dataset.theme = savedTheme;

    if (!themeButton) {
        return;
    }

    themeButton.addEventListener("click", () => {
        const nextTheme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
        document.documentElement.dataset.theme = nextTheme;
        localStorage.setItem("film-theme", nextTheme);
    });
}

function showAuthMessage(message, isError = false) {
    const messageBox = document.querySelector("[data-auth-message]");

    if (!messageBox) {
        return;
    }

    messageBox.textContent = message;
    messageBox.classList.toggle("error-message", isError);
}

async function loadAccount() {
    const result = await getData("/api/me");
    const forms = document.querySelector("[data-account-forms]");
    const session = document.querySelector("[data-account-session]");
    const accountName = document.querySelector("[data-account-name]");
    const accountLabel = document.querySelector(".account-label");

    forms.hidden = Boolean(result.user);
    session.hidden = !result.user;

    if (result.user) {
        accountName.textContent = result.user.username;
        accountLabel.textContent = result.user.username;
    } else {
        accountLabel.textContent = "Hesabım";
    }
}

function setupAccount() {
    const modal = document.querySelector("[data-account-modal]");
    const openButton = document.querySelector("[data-open-account]");

    openButton.addEventListener("click", async () => {
        modal.hidden = false;
        showAuthMessage("");

        try {
            await loadAccount();
        } catch (error) {
            showAuthMessage(error.message, true);
        }
    });

    modal.querySelectorAll("[data-close-account]").forEach((button) => {
        button.addEventListener("click", (event) => {
            if (event.target === button) {
                modal.hidden = true;
            }
        });
    });

    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
            modal.hidden = true;
        }
    });

    for (const [formSelector, endpoint] of [
        ["[data-register-form]", "/api/register"],
        ["[data-login-form]", "/api/login"]
    ]) {
        const form = modal.querySelector(formSelector);

        form.addEventListener("submit", async (event) => {
            event.preventDefault();
            const submitButton = form.querySelector("button");
            const data = Object.fromEntries(new FormData(form).entries());

            submitButton.disabled = true;

            try {
                const result = await getData(endpoint, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(data)
                });
                showAuthMessage(result.message);
                form.reset();

                if (endpoint === "/api/login") {
                    window.location.reload();
                }
            } catch (error) {
                showAuthMessage(error.message, true);
            } finally {
                submitButton.disabled = false;
            }
        });
    }

    modal.querySelector("[data-logout]").addEventListener("click", async () => {
        try {
            await getData("/api/logout", { method: "POST" });
            window.location.reload();
        } catch (error) {
            showAuthMessage(error.message, true);
        }
    });

    loadAccount().catch((error) => {
        console.error("Hesap bilgisi alınamadı:", error);
    });
}

function makeMovieCard(item, isFavoritePage, favoriteIds) {
    const card = document.createElement("article");
    const image = document.createElement("img");
    const title = document.createElement("h3");
    const description = document.createElement("p");
    const button = document.createElement("button");

    card.className = "movie-card";
    image.src = item.image;
    image.alt = item.title;
    title.textContent = item.title;
    description.textContent = item.description;
    button.className = "favorite-button";

    if (isFavoritePage) {
        button.textContent = "Listemden çıkar";
    } else if (favoriteIds.has(item.id)) {
        button.textContent = "Listemde";
        button.disabled = true;
    } else {
        button.textContent = "Listeme ekle";
    }

    button.addEventListener("click", async () => {
        button.disabled = true;

        try {
            if (isFavoritePage) {
                await getData(`/api/favorites/${item.id}`, { method: "DELETE" });
                card.remove();
                showEmptyFavorites();
            } else {
                await getData("/api/favorites", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ mediaId: item.id })
                });
                button.textContent = "Listemde";
            }
        } catch (error) {
            button.disabled = false;
            showMessage(error.message, true, card.closest("section")?.querySelector(".page-message"));
        }
    });

    card.append(image, title, description, button);
    return card;
}

function showMessage(message, isError = false, messageBox = document.querySelector(".page-message")) {

    if (!messageBox) {
        return;
    }

    messageBox.textContent = message;
    messageBox.classList.toggle("error-message", isError);
}

function showEmptyFavorites() {
    const container = document.querySelector("[data-favorites]");
    const message = container?.closest("section")?.querySelector(".page-message");

    if (container && container.children.length === 0) {
        showMessage("Henüz listene film eklemedin.", false, message);
    }
}

async function loadMedia() {
    const containers = document.querySelectorAll("[data-media-type], [data-favorites]");

    for (const container of containers) {
        const isFavoritePage = container.hasAttribute("data-favorites");
        const message = container.closest("section")?.querySelector(".page-message");

        try {
            let items;
            let favorites = [];

            if (isFavoritePage) {
                const account = await getData("/api/me");

                if (!account.user) {
                    if (message) {
                        message.textContent = "Listeni kullanmak için önce giriş yapmalısın.";
                    }
                    continue;
                }

                items = await getData("/api/favorites");
            } else {
                const [mediaItems, account] = await Promise.all([
                    getData(`/api/media?type=${container.dataset.mediaType}`),
                    getData("/api/me")
                ]);
                items = mediaItems;
                favorites = account.user ? await getData("/api/favorites") : [];
            }

            const favoriteIds = new Set(favorites.map((item) => item.id));
            const limitedItems = container.dataset.limit
                ? items.slice(0, Number(container.dataset.limit))
                : items;

            if (limitedItems.length === 0) {
                if (message) {
                    message.textContent = isFavoritePage
                        ? "Henüz listene film eklemedin."
                        : "Bu bölümde henüz içerik yok.";
                }
                continue;
            }

            if (isFavoritePage && message) {
                message.textContent = "";
                message.classList.remove("error-message");
            }

            for (const item of limitedItems) {
                container.append(makeMovieCard(item, isFavoritePage, favoriteIds));
            }
        } catch (error) {
            console.error("İçerikler yüklenemedi:", error);

            if (message) {
                message.textContent = error.message;
                message.classList.add("error-message");
            }
        }
    }
}

function setupContactForm() {
    const form = document.querySelector("#contact-form");

    if (!form) {
        return;
    }

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const formData = new FormData(form);
        const data = Object.fromEntries(formData.entries());
        const submitButton = form.querySelector("button");

        submitButton.disabled = true;

        try {
            const result = await getData("/api/messages", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(data)
            });
            showMessage(result.message);
            form.reset();
        } catch (error) {
            showMessage(error.message, true);
        } finally {
            submitButton.disabled = false;
        }
    });
}

setupTheme();
setupAccount();
loadMedia();
setupContactForm();
