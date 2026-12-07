
from pydantic import BaseModel, Field

class IngestRequest(BaseModel):
    url: str

class ChatRequest(BaseModel):
    video_id: str = Field(min_length=11, max_length=11)
    question: str = Field(min_length=1, max_length=4000)