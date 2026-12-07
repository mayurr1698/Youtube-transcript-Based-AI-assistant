
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from backend.schemas import IngestRequest, ChatRequest

from backend.transcript_service import (
    extract_video_id,
    get_transcript
)

from backend.rag_service import (
    create_vector_store,
    ask_question
)

app = FastAPI(
    title="YouTube RAG API",
    description="Chat with YouTube videos using OpenAI and RAG",
    version="1.0.0"
)

# Development CORS configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "chrome-extension://fmfblcpeppflagjdhjeiofannfaifbmj"
    ],
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "Authorization"]
)

@app.get("/")
def home():

    return {
        "message": "YouTube RAG API is running"
    }

@app.get("/health")
def health():

    return {
        "status": "healthy"
    }

# Ingest YouTube video
@app.post("/ingest")
def ingest_video(request: IngestRequest):

    try:

        video_id = extract_video_id(request.url)

        transcript = get_transcript(video_id)

        chunk_count = create_vector_store(
            video_id,
            transcript
        )

        return {
            "success": True,
            "video_id": video_id,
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

# Chat with indexed video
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