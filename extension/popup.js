
const API_URL = "https://youtube-transcript-assitant.onrender.com";

const loadButton = document.getElementById("loadVideo");
const sendButton = document.getElementById("sendQuestion");

const statusElement = document.getElementById("status");
const chatContainer = document.getElementById("chat");

const videoTitle = document.getElementById("videoTitle");
const videoIdElement = document.getElementById("videoId");

const questionInput = document.getElementById("question");

let activeVideoId = null;

function getExtensionApi() {
    const api = globalThis.chrome?.runtime?.id
        ? globalThis.chrome
        : globalThis.browser?.runtime?.id
            ? globalThis.browser
            : null;

    if (!api) {
        throw new Error(
            "Extension APIs are unavailable. Open this UI from the installed browser extension popup, not from Render or a regular web page."
        );
    }

    return api;
}


function setStatus(message, type = "") {
    statusElement.textContent = message;
    statusElement.className = `status ${type}`;
}


function getVideoDetails(url) {

    const parsedUrl = new URL(url);

    let id = null;

    if (parsedUrl.hostname === "youtu.be") {

        id = parsedUrl.pathname.split("/")[1];

    } else if (
        ["youtube.com", "www.youtube.com", "m.youtube.com"]
            .includes(parsedUrl.hostname)
    ) {

        if (parsedUrl.pathname === "/watch") {

            id = parsedUrl.searchParams.get("v");

        } else if (
            parsedUrl.pathname.startsWith("/shorts/") ||
            parsedUrl.pathname.startsWith("/embed/")
        ) {

            id = parsedUrl.pathname.split("/")[2];
        }
    }

    if (!id || !/^[a-zA-Z0-9_-]{11}$/.test(id)) {
        throw new Error("Invalid YouTube video URL.");
    }

    return {
        videoId: id,
        url: parsedUrl.href
    };
}

function addMessage(role, message, sources = []) {

    const welcome = chatContainer.querySelector(
        ".welcome-message"
    );

    if (welcome) {
        welcome.remove();
    }

    const messageDiv = document.createElement("div");

    messageDiv.className =
        role === "You"
            ? "message user-message"
            : "message ai-message";

    const label = document.createElement("span");

    label.className = "message-label";
    label.textContent = role;

    const content = document.createElement("div");

    content.className = "message-content";
    content.textContent = message;

    messageDiv.append(label, content);

    if (sources.length > 0) {

        const sourceDiv = document.createElement("div");

        sourceDiv.className = "sources";

        const heading = document.createElement("strong");
        heading.textContent = "Retrieved sources:";

        sourceDiv.appendChild(heading);

        sources.forEach(source => {

            const item = document.createElement("div");

            item.textContent =
                `[${source.timestamp}] ${source.text}`;

            sourceDiv.appendChild(item);

        });

        messageDiv.appendChild(sourceDiv);
    }

    chatContainer.appendChild(messageDiv);

    chatContainer.scrollTop = chatContainer.scrollHeight;
}


// ----------------------------------
// API request helper
// ----------------------------------

function formatApiDetail(detail) {
    if (typeof detail === "string") {
        return detail;
    }

    if (Array.isArray(detail)) {
        return detail.map(issue => {
            if (typeof issue === "string") {
                return issue;
            }

            if (!issue || typeof issue !== "object") {
                return String(issue);
            }

            const location = Array.isArray(issue.loc)
                ? issue.loc.join(".")
                : "";
            const message = typeof issue.msg === "string"
                ? issue.msg
                : JSON.stringify(issue);

            return location ? `${location}: ${message}` : message;
        }).join("; ");
    }

    if (detail && typeof detail === "object") {
        return detail.message || JSON.stringify(detail);
    }

    return "";
}

async function apiRequest(endpoint, payload) {

    const response = await fetch(
        `${API_URL}${endpoint}`,
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify(payload)
        }
    );

    let data;

    try {
        data = await response.json();
    } catch (error) {
        if (!(error instanceof SyntaxError)) {
            throw error;
        }

        throw new Error(
            `The backend returned an empty or invalid JSON response (HTTP ${response.status}). Check the Render service logs.`
        );
    }

    if (!response.ok) {
        const detail = formatApiDetail(data.detail);
        throw new Error(detail || `API error: ${response.status}`);
    }

    return data;
}


// ----------------------------------
// Load current YouTube video
// ----------------------------------

loadButton.addEventListener("click", async () => {

    try {

        loadButton.disabled = true;

        setStatus("Detecting current YouTube video...");

        const api = getExtensionApi();
        const [tab] = await api.tabs.query({
            active: true,
            currentWindow: true
        });

        if (!tab?.id || !tab?.url) {
            throw new Error("Unable to detect current tab.");
        }

        const video = getVideoDetails(tab.url);

        setStatus("Fetching transcript and indexing on Render...");

        const result = await apiRequest(
            "/ingest",
            {
                video_id: video.videoId
            }
        );

        activeVideoId = result.video_id;

        await api.storage.local.set({
            activeVideoId: activeVideoId,
            videoUrl: video.url
        });

        videoTitle.textContent =
            tab.title || "YouTube Video";

        videoIdElement.textContent =
            `Video ID: ${activeVideoId}`;

        setStatus(
            `Indexed successfully: ${result.chunks_created} chunks`,
            "success"
        );

        addMessage(
            "AI",
            "Your video has been indexed successfully. Ask me anything about it!"
        );

    } catch (error) {

        console.error("Video ingestion error:", error);

        setStatus(error.message, "error");

    } finally {

        loadButton.disabled = false;
    }
});


// ----------------------------------
// Ask AI
// ----------------------------------

async function askAI(question) {

    if (!activeVideoId) {

        const api = getExtensionApi();
        const saved = await api.storage.local.get([
            "activeVideoId"
        ]);

        activeVideoId = saved.activeVideoId;
    }

    if (!activeVideoId) {
        throw new Error("Please load a YouTube video first.");
    }

    const result = await apiRequest(
        "/chat",
        {
            video_id: activeVideoId,
            question: question
        }
    );

    addMessage(
        "AI",
        result.answer,
        result.sources || []
    );
}


// ----------------------------------
// Chat form
// ----------------------------------

document
    .getElementById("chatForm")
    .addEventListener("submit", async (event) => {

        event.preventDefault();

        const question = questionInput.value.trim();

        if (!question) return;

        addMessage("You", question);

        questionInput.value = "";

        sendButton.disabled = true;

        setStatus("GPT is generating an answer...");

        try {

            await askAI(question);

            setStatus("Ready", "success");

        } catch (error) {

            console.error("Chat error:", error);

            setStatus(error.message, "error");

        } finally {

            sendButton.disabled = false;
        }
    });


// ----------------------------------
// Clear chat
// ----------------------------------

document
    .getElementById("clearChat")
    .addEventListener("click", () => {

        chatContainer.innerHTML = `
            <div class="welcome-message">
                <h4>Chat cleared</h4>
                <p>Ask a new question about your video.</p>
            </div>
        `;
    });


// ----------------------------------
// Restore selected video
// ----------------------------------

async function initialize() {

    try {
        const api = getExtensionApi();
        const saved = await api.storage.local.get([
            "activeVideoId",
            "videoUrl"
        ]);

        activeVideoId = saved.activeVideoId || null;

        if (activeVideoId) {

            videoIdElement.textContent =
                `Video ID: ${activeVideoId}`;

            videoTitle.textContent =
                "Previously loaded video";

            setStatus(
                "Previous video restored",
                "success"
            );
        }
    } catch (error) {
        console.error("Extension initialization error:", error);
        setStatus(error.message, "error");
    }
}


initialize();
