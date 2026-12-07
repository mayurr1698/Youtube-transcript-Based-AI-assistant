
import re
import time
import httpx

TRANSCRIPTFOX_API = (
    "https://www.transcriptfox.com/api/v1/transcripts"
)


def request_transcript_page(video_url: str, offset: int = 0):

    payload = {
        "url": video_url,
        "offset": offset,
        "limit": 12000
    }

    with httpx.Client(timeout=60) as client:

        for attempt in range(24):

            response = client.post(
                TRANSCRIPTFOX_API,
                json=payload
            )

            if response.status_code == 202:
                data = response.json()

                if data.get("pending"):

                    wait_time = int(
                        data.get("poll_after", 5)
                    )

                    print(
                        f"Transcript pending. "
                        f"Waiting {wait_time} seconds..."
                    )

                    time.sleep(max(1, wait_time))
                    continue

            if response.status_code == 429:
                raise RuntimeError(
                    "TranscriptFox free daily allowance "
                    "has been reached. Try again after the "
                    "daily reset."
                )

            if response.status_code == 503:
                raise RuntimeError(
                    "TranscriptFox is temporarily busy. "
                    "Please try again later."
                )

            response.raise_for_status()

            data = response.json()

            if data.get("pending"):

                wait_time = int(
                    data.get("poll_after", 5)
                )

                time.sleep(max(1, wait_time))
                continue

            if not data.get("ok"):
                raise RuntimeError(
                    data.get("message")
                    or data.get("error")
                    or "TranscriptFox could not retrieve this transcript."
                )

            if not isinstance(data.get("text"), str):
                raise RuntimeError(
                    "TranscriptFox returned no transcript text."
                )

            return data

    raise TimeoutError(
        "TranscriptFox processing took too long."
    )


def get_transcript(video_id: str):

    video_url = (
        f"https://www.youtube.com/watch?v={video_id}"
    )

    offset = 0
    full_text = []

    while True:

        print(
            f"Fetching transcript page at offset {offset}"
        )

        data = request_transcript_page(
            video_url,
            offset
        )

        text = data.get("text", "").strip()

        if text:
            full_text.append(text)

        next_offset = data.get("next_offset")

        if next_offset is None:
            break

        next_offset = int(next_offset)

        if next_offset <= offset:
            raise RuntimeError(
                "Invalid pagination offset from TranscriptFox."
            )

        offset = next_offset

    combined_text = "\n\n".join(full_text).strip()

    if not combined_text:
        raise ValueError(
            "No transcript available for this video."
        )

    # Split transcript into paragraphs.
    # TranscriptFox's text API does not provide
    # timestamped segments in this response format.
    paragraphs = re.split(
        r"\n\s*\n",
        combined_text
    )

    transcript = []

    for paragraph in paragraphs:

        paragraph = paragraph.strip()

        if not paragraph:
            continue

        transcript.append({
            "text": paragraph,
            "start": None,
            "duration": None
        })

    return transcript
