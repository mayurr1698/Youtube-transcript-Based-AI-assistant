
import os
from urllib.parse import urlparse, parse_qs

from youtube_transcript_api import YouTubeTranscriptApi
from youtube_transcript_api.proxies import GenericProxyConfig


def extract_video_id(url: str) -> str:

    parsed = urlparse(url)

    if parsed.hostname == "youtu.be":
        video_id = parsed.path.strip("/").split("/")[0]

    elif parsed.hostname in (
        "youtube.com",
        "www.youtube.com",
        "m.youtube.com"
    ):
        if parsed.path == "/watch":
            video_id = parse_qs(parsed.query).get("v", [""])[0]

        elif parsed.path.startswith(("/shorts/", "/embed/")):
            video_id = parsed.path.split("/")[2]

        else:
            video_id = ""

    else:
        video_id = ""

    if not video_id or len(video_id) != 11:
        raise ValueError("Invalid YouTube URL")

    return video_id


def get_transcript(video_id: str):

    proxy_url = os.getenv("YOUTUBE_TRANSCRIPT_PROXY_URL")
    proxy_config = (
        GenericProxyConfig(http_url=proxy_url, https_url=proxy_url)
        if proxy_url
        else None
    )
    api = YouTubeTranscriptApi(proxy_config=proxy_config)

    transcripts = list(api.list(video_id))

    if not transcripts:
        raise ValueError("No transcript available")

    selected = next(
        (transcript for transcript in transcripts if transcript.language_code == "en"),
        None
    ) or next(
        (transcript for transcript in transcripts if transcript.language_code == "hi"),
        transcripts[0]
    )

    fetched_transcript = selected.fetch()

    transcript = []

    for snippet in fetched_transcript.snippets:

        transcript.append({
            "text": snippet.text,
            "start": snippet.start,
            "duration": snippet.duration
        })

    if not transcript:
        raise ValueError("No transcript available")

    return transcript
