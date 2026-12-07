
const API_URL = "http://127.0.0.1:8000";

const loadButton = document.getElementById("loadVideo");
const sendButton = document.getElementById("sendQuestion");

const statusElement = document.getElementById("status");
const chatContainer = document.getElementById("chat");

const videoTitle = document.getElementById("videoTitle");
const videoIdElement = document.getElementById("videoId");

const questionInput = document.getElementById("question");

let activeVideoId = null;


// ------------------------------
// Utility functions
// ------------------------------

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


// ------------------------------
// Chat UI
// ------------------------------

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


// ------------------------------
// API request helper
// ------------------------------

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

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {

        throw new Error(
            data.detail || `API error: ${response.status}`
        );
    }

    return data;
}


// ------------------------------
// Load current YouTube video
// ------------------------------

loadButton.addEventListener("click", async () => {

    try {

        loadButton.disabled = true;

        setStatus("Extracting transcript...");

        const [tab] = await chrome.tabs.query({
            active: true,
            currentWindow: true
        });

        if (!tab?.url) {
            throw new Error("Unable to detect current tab.");
        }

        const video = getVideoDetails(tab.url);

        const result = await apiRequest(
            "/ingest",
            {
                url: video.url
            }
        );

        activeVideoId = result.video_id;

        await chrome.storage.local.set({
            activeVideoId,
            videoUrl: video.url
        });

        videoTitle.textContent = tab.title || "YouTube Video";

        videoIdElement.textContent =
            `Video ID: ${activeVideoId}`;

        setStatus(
            `Indexed successfully: ${result.chunks_created} chunks`,
            "success"
        );

        addMessage(
            "AI",
            "Your video has been indexed. Ask me anything about it!"
        );

    } catch (error) {

        setStatus(error.message, "error");

    } finally {

        loadButton.disabled = false;
    }
});


// ------------------------------
// Ask AI
// ------------------------------

async function askAI(question) {

    if (!activeVideoId) {

        const saved = await chrome.storage.local.get([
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


// ------------------------------
// Chat form
// ------------------------------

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

            setStatus(error.message, "error");

        } finally {

            sendButton.disabled = false;
        }
    });


// ------------------------------
// Clear chat
// ------------------------------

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


// ------------------------------
// Restore selected video
// ------------------------------

async function initialize() {

    const saved = await chrome.storage.local.get([
        "activeVideoId",
        "videoUrl"
    ]);

    activeVideoId = saved.activeVideoId || null;

    if (activeVideoId) {

        videoIdElement.textContent =
            `Video ID: ${activeVideoId}`;

        videoTitle.textContent = "Previously loaded video";

        setStatus("Previous video restored", "success");
    }
}

initialize();
