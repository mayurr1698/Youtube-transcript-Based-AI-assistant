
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

async function extractTranscript(tabId) {
    const api = getExtensionApi();

    if (!api.scripting?.executeScript) {
        throw new Error(
            "This browser does not provide the scripting API required to read captions. Use a supported Manifest V3 browser and reload the extension."
        );
    }

    const results = await api.scripting.executeScript({
        target: { tabId },
        world: "MAIN",
        func: async () => {
            const tracks =
                window.ytInitialPlayerResponse
                    ?.captions
                    ?.playerCaptionsTracklistRenderer
                    ?.captionTracks || [];

            if (!tracks.length) {
                return { error: "No accessible captions found for this video." };
            }

            const selected =
                tracks.find(track => track.languageCode === "en") ||
                tracks.find(track => track.languageCode === "hi") ||
                tracks[0];
            const transcript = [];
            const jsonUrl = new URL(selected.baseUrl);
            jsonUrl.searchParams.set("fmt", "json3");

            const jsonResponse = await fetch(jsonUrl.toString(), {
                credentials: "include"
            });

            if (jsonResponse.ok) {
                try {
                    const data = await jsonResponse.json();

                    for (const event of data.events || []) {
                        if (!event.segs) continue;

                        const text = event.segs
                            .map(segment => segment.utf8 || "")
                            .join("")
                            .trim();

                        if (!text) continue;

                        transcript.push({
                            text,
                            start: (event.tStartMs || 0) / 1000,
                            duration: (event.dDurationMs || 0) / 1000
                        });
                    }
                } catch (error) {
                    if (!(error instanceof SyntaxError)) {
                        throw error;
                    }
                }
            }

            if (!transcript.length) {
                const srv3Url = new URL(selected.baseUrl);
                srv3Url.searchParams.set("fmt", "srv3");

                const srv3Response = await fetch(srv3Url.toString(), {
                    credentials: "include"
                });

                if (!srv3Response.ok) {
                    return {
                        error: `Could not retrieve captions. HTTP ${srv3Response.status}`
                    };
                }

                const xml = await srv3Response.text();
                const xmlDocument = new DOMParser().parseFromString(
                    xml,
                    "application/xml"
                );

                for (const node of xmlDocument.querySelectorAll("text, p")) {
                    const legacy = node.localName === "text";
                    const startValue = node.getAttribute(legacy ? "start" : "t");
                    const durationValue = node.getAttribute(legacy ? "dur" : "d");
                    const text = node.textContent.trim();

                    if (!startValue || !durationValue || !text) continue;

                    const start = Number(startValue);
                    const duration = Number(durationValue);

                    if (!Number.isFinite(start) || !Number.isFinite(duration)) {
                        continue;
                    }

                    transcript.push({
                        text,
                        start: legacy ? start : start / 1000,
                        duration: legacy ? duration : duration / 1000
                    });
                }
            }

            return transcript.length
                ? { transcript }
                : { error: "YouTube returned no usable captions for this video." };
        }
    });

    const result = results?.[0]?.result;

    if (!result || !Array.isArray(result.transcript)) {
        throw new Error(result?.error || "Could not read captions from YouTube.");
    }

    return result.transcript;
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

        setStatus("Extracting captions from YouTube...");

        const transcript = await extractTranscript(tab.id);

        setStatus("Sending transcript to Render for indexing...");

        const result = await apiRequest(
            "/ingest",
            {
                video_id: video.videoId,
                transcript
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
