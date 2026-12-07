
import os

from dotenv import load_dotenv

from langchain_core.documents import Document
from langchain_text_splitters import RecursiveCharacterTextSplitter
from langchain_community.vectorstores import FAISS
from langchain_openai import OpenAIEmbeddings, ChatOpenAI

load_dotenv()

BASE_DIR = os.path.dirname(
    os.path.dirname(os.path.abspath(__file__))
)

STORE_DIR = os.path.join(BASE_DIR, "vector_store")

os.makedirs(STORE_DIR, exist_ok=True)

# 1. OpenAI embeddings
embeddings = OpenAIEmbeddings(
    model=os.getenv(
        "OPENAI_EMBEDDING_MODEL",
        "text-embedding-3-small"
    )
)

# 2. OpenAI chat model
llm = ChatOpenAI(
    model=os.getenv("OPENAI_CHAT_MODEL", "gpt-5.5"),
    temperature=0.2
)

# Cache loaded FAISS indexes
vector_stores = {}

def format_time(seconds: float):

    minutes = int(seconds // 60)
    secs = int(seconds % 60)

    return f"{minutes:02d}:{secs:02d}"

# 3. Convert transcript into timestamped documents

def create_documents(transcript):

    documents = []

    current_segments = []
    current_length = 0
    chunk_start = None
    chunk_end = None

    for segment in transcript:

        text = segment["text"]

        if not text.strip():
            continue

        start = segment.get("start")
        duration = segment.get("duration")

        # TranscriptFox text has no segment timestamps.
        end = (
            start + duration
            if start is not None and duration is not None
            else None
        )

        if not current_segments:
            chunk_start = start

        current_segments.append(text)
        current_length += len(text) + 1

        chunk_end = end

        if current_length >= 1000:

            documents.append(
                Document(
                    page_content=" ".join(current_segments),
                    metadata={
                        "start": chunk_start,
                        "end": chunk_end,
                        "start_time": (
                            format_time(chunk_start)
                            if chunk_start is not None
                            else "N/A"
                        ),
                        "end_time": (
                            format_time(chunk_end)
                            if chunk_end is not None
                            else "N/A"
                        )
                    }
                )
            )

            current_segments = []
            current_length = 0
            chunk_start = None
            chunk_end = None

    # Add remaining text
    if current_segments:

        documents.append(
            Document(
                page_content=" ".join(current_segments),
                metadata={
                    "start": chunk_start,
                    "end": chunk_end,
                    "start_time": (
                        format_time(chunk_start)
                        if chunk_start is not None
                        else "N/A"
                    ),
                    "end_time": (
                        format_time(chunk_end)
                        if chunk_end is not None
                        else "N/A"
                    )
                }
            )
        )

    return documents

# 4. Create and save FAISS index
def create_vector_store(video_id, transcript):

    documents = create_documents(transcript)

    if not documents:
        raise ValueError("No valid transcript documents")

    splitter = RecursiveCharacterTextSplitter(
        chunk_size=1000,
        chunk_overlap=150
    )

    chunks = splitter.split_documents(documents)

    db = FAISS.from_documents(
        chunks,
        embeddings
    )

    save_path = os.path.join(STORE_DIR, video_id)

    os.makedirs(save_path, exist_ok=True)

    db.save_local(save_path)

    vector_stores[video_id] = db

    return len(chunks)

# 5. Load an existing FAISS index
def load_vector_store(video_id):

    if video_id in vector_stores:
        return vector_stores[video_id]

    save_path = os.path.join(STORE_DIR, video_id)

    if not os.path.exists(save_path):
        raise ValueError("Video not indexed. Load it first.")

    db = FAISS.load_local(
        save_path,
        embeddings,
        allow_dangerous_deserialization=True
    )

    vector_stores[video_id] = db

    return db

# 6. Retrieve relevant chunks
def retrieve_context(video_id, question):

    db = load_vector_store(video_id)

    docs = db.similarity_search(
        question,
        k=4
    )

    return docs

# 7. Generate answer
def ask_question(video_id, question):

    docs = retrieve_context(
        video_id,
        question
    )

    context = "\n\n".join(
        f"""
        Timestamp: {doc.metadata['start_time']}
        Transcript: {doc.page_content}
        """
        for doc in docs
    )

    prompt = f"""
    You are an intelligent YouTube video assistant.

    Answer the user's question using only the
    retrieved transcript context.

    Rules:
    - Do not invent information.
    - If the answer is unavailable, say so.
    - Include relevant timestamps.
    - Keep answers clear and structured.

    RETRIEVED CONTEXT:
    {context}

    QUESTION:
    {question}
    """

    response = llm.invoke(prompt)

    return {
        "answer": response.content,
        "sources": [
            {
                "text": doc.page_content,
                "start": doc.metadata["start"],
                "end": doc.metadata["end"],
                "timestamp": doc.metadata["start_time"]
            }
            for doc in docs
        ]
    }