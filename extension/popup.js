
const API_URL = "https://youtube-transcript-assitant.onrender.com";

const loadButton = document.getElementById("loadVideo");
const sendButton = document.getElementById("sendQuestion");

const statusElement = document.getElementById("status");
const chatContainer = document.getElementById("chat");

const videoTitle = document.getElementById("videoTitle");
const videoIdElement = document.getElementById("videoId");

const questionInput = document.getElementById("question");

let activeVideoId = null;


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

async function getCaptionTrackUrl(tabId) {

    const results = await chrome.scripting.executeScript({
        target: {
            tabId: tabId
        },
        world: "MAIN",
        func: () => {

            const player =
                window.ytInitialPlayerResponse;

            const tracks =
                player?.captions
                    ?.playerCaptionsTracklistRenderer
                    ?.captionTracks || [];

            if (!tracks.length) {
                return null;
            }

            // Prefer English, then Hindi, then first available track
            const selected =
                tracks.find(track =>
                    track.languageCode === "en"
                ) ||
                tracks.find(track =>
                    track.languageCode === "hi"
                ) ||
                tracks[0];

            return selected.baseUrl;
        }
    });

    return results?.[0]?.result || null;
}


async function extractTranscript(tabId) {

    const captionUrl = await getCaptionTrackUrl(tabId);

    if (!captionUrl) {
        throw new Error(
            "No accessible captions found. Refresh the YouTube video and try again."
        );
    }

    const url = new URL(captionUrl);

    url.searchParams.set("fmt", "json3");

    const response = await fetch(url.toString());

    if (!response.ok) {
        throw new Error(
            `Could not retrieve captions. HTTP ${response.status}`
        );
    }

    const data = await response.json();

    const transcript = [];

    for (const event of data.events || []) {

        if (!event.segs) continue;

        const text = event.segs
            .map(segment => segment.utf8 || "")
            .join("")
            .trim();

        if (!text) continue;

        transcript.push({
            text: text,
            start: (event.tStartMs || 0) / 1000,
            duration: (event.dDurationMs || 0) / 1000
        });
    }

    if (!transcript.length) {
        throw new Error(
            "YouTube returned no usable transcript segments."
        );
    }

    return transcript;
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


// ----------------------------------
// Load current YouTube video
// ----------------------------------

loadButton.addEventListener("click", async () => {

    try {

        loadButton.disabled = true;

        setStatus("Detecting current YouTube video...");

        const [tab] = await chrome.tabs.query({
            active: true,
            currentWindow: true
        });

        if (!tab?.id || !tab?.url) {
            throw new Error("Unable to detect current tab.");
        }

        const video = getVideoDetails(tab.url);

        setStatus("Extracting transcript from YouTube...");

        // Extract captions inside Chrome
        const transcript = await extractTranscript(tab.id);

        setStatus(
            `Extracted ${transcript.length} transcript segments. Sending to backend...`
        );

        // Send transcript to Render
        const result = await apiRequest(
            "/ingest",
            {
                video_id: video.videoId,
                transcript: transcript
            }
        );

        activeVideoId = result.video_id;

        await chrome.storage.local.set({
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

    const saved = await chrome.storage.local.get([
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
}


initialize();
