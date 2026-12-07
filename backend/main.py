
import os

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from backend.schemas import IngestRequest, TranscriptRequest, ChatRequest

from backend.rag_service import (
    create_vector_store,
    ask_question
)
from backend.transcript_service import get_transcript

app = FastAPI(
    title="YouTube RAG API",
    description="Chat with YouTube videos using OpenAI and RAG",
    version="1.1.0"
)

app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"chrome-extension://[a-p]{32}",
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"]
)


@app.get("/")
def home():
    return {"message": "YouTube RAG API is running"}


@app.get("/health")
def health():
    return {"status": "healthy"}

@app.post("/transcript")
def fetch_transcript(request: TranscriptRequest):
    if not os.getenv("YOUTUBE_TRANSCRIPT_PROXY_URL"):
        raise HTTPException(
            status_code=503,
            detail="Configure YOUTUBE_TRANSCRIPT_PROXY_URL in Render to enable server transcript fallback."
        )

    try:
        return {
            "video_id": request.video_id,
            "transcript": get_transcript(request.video_id)
        }

    except Exception as error:
        raise HTTPException(
            status_code=502,
            detail=f"Proxy transcript retrieval failed ({type(error).__name__}). Check the Render logs and proxy configuration."
        )


@app.post("/ingest")
def ingest_video(request: IngestRequest):
    try:
        transcript = [
            segment.model_dump()
            for segment in request.transcript
        ]

        chunk_count = create_vector_store(
            request.video_id,
            transcript
        )

        return {
            "success": True,
            "video_id": request.video_id,
            "transcript_segments": len(transcript),
            "chunks_created": chunk_count,
            "message": "Video successfully indexed"
        }

    except ValueError as error:
        raise HTTPException(
            status_code=400,
            detail=str(error)
        )

    except Exception as error:
        raise HTTPException(
            status_code=502,
            detail=f"Video ingestion failed: {str(error)}"
        )


@app.post("/chat")
def chat(request: ChatRequest):
    try:
        result = ask_question(
            request.video_id,
            request.question
        )

        return {
            "success": True,
            "video_id": request.video_id,
            **result
        }

    except ValueError as error:
        raise HTTPException(
            status_code=404,
            detail=str(error)
        )

    except Exception as error:
        raise HTTPException(
            status_code=500,
            detail=f"Question answering failed: {str(error)}"
        )
