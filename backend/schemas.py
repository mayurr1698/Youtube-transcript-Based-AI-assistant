
from pydantic import BaseModel, Field

class TranscriptSegment(BaseModel):
    text: str = Field(min_length=1)
    start: float = Field(ge=0)
    duration: float = Field(ge=0)

class IngestRequest(BaseModel):
    video_id: str = Field(pattern=r"^[A-Za-z0-9_-]{11}$")
    transcript: list[TranscriptSegment] = Field(min_length=1)

class TranscriptRequest(BaseModel):
    video_id: str = Field(pattern=r"^[A-Za-z0-9_-]{11}$")


class ChatRequest(BaseModel):
    video_id: str = Field(pattern=r"^[A-Za-z0-9_-]{11}$")
    question: str = Field(min_length=1, max_length=4000)
